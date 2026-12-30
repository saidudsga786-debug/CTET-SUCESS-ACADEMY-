import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createClient } from '@supabase/supabase-js';
import Razorpay from 'razorpay';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const required = ['SUPABASE_URL','SUPABASE_ANON_KEY','SUPABASE_SERVICE_ROLE_KEY'];
for (const key of required) if (!process.env[key]) console.warn(`Missing environment variable: ${key}`);

const adminDb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false }
});
const authClient = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);
const razorpay = process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
  ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
  : null;

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '2mb' }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/api/', rateLimit({ windowMs: 60_000, limit: 100, standardHeaders: true, legacyHeaders: false }));

async function requireUser(req, res, next) {
  try {
    const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!token) return res.status(401).json({ error: 'Please sign in.' });
    const { data, error } = await authClient.auth.getUser(token);
    if (error || !data.user) return res.status(401).json({ error: 'Invalid or expired session.' });
    req.user = data.user;
    const { data: profile } = await adminDb.from('profiles').select('role,premium_until').eq('id', req.user.id).single();
    req.profile = profile || { role: 'student', premium_until: null };
    next();
  } catch { res.status(401).json({ error: 'Authentication failed.' }); }
}
function requireAdmin(req,res,next) {
  if (req.profile?.role !== 'admin') return res.status(403).json({ error: 'Admin access required.' });
  next();
}
function hasPremium(profile) {
  return !!profile?.premium_until && new Date(profile.premium_until).getTime() > Date.now();
}
function cleanQuestion(q) {
  return q && typeof q.q === 'string' && Array.isArray(q.options) && q.options.length === 4 &&
    Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 3;
}

app.get('/api/me', requireUser, (req,res) => res.json({
  id:req.user.id, email:req.user.email, role:req.profile.role, premium:hasPremium(req.profile), premium_until:req.profile.premium_until
}));

app.get('/api/sets', async (req,res) => {
  const { data, error } = await adminDb.from('question_sets')
    .select('id,year,session,paper,set_code,duration_minutes,access,question_paper_url,official_key_url,questions')
    .eq('published',true).order('year',{ascending:false}).order('session');
  if (error) return res.status(500).json({error:'Could not load question bank.'});
  res.json(data || []);
});

app.get('/api/sets/:id', requireUser, async (req,res) => {
  const { data, error } = await adminDb.from('question_sets').select('*').eq('id',req.params.id).eq('published',true).single();
  if (error || !data) return res.status(404).json({error:'Question set not found.'});
  if (data.access === 'paid' && !hasPremium(req.profile)) return res.status(402).json({error:'Premium membership required.'});
  // Do not send correct answers until the student submits.
  const questions = (data.questions || []).map(({q,options}) => ({q,options}));
  res.json({...data, questions});
});

app.post('/api/sets/:id/submit', requireUser, async (req,res) => {
  const { answers } = req.body || {};
  const { data: set, error } = await adminDb.from('question_sets').select('*').eq('id',req.params.id).eq('published',true).single();
  if (error || !set) return res.status(404).json({error:'Question set not found.'});
  if (set.access === 'paid' && !hasPremium(req.profile)) return res.status(402).json({error:'Premium membership required.'});
  if (!Array.isArray(answers) || answers.length !== set.questions.length) return res.status(400).json({error:'Submit one answer entry per question.'});
  let correct=0, incorrect=0, unanswered=0;
  const review = set.questions.map((q,i) => {
    const selected = answers[i] === null || answers[i] === undefined ? null : Number(answers[i]);
    if (selected === null) unanswered++;
    else if (selected === q.answer) correct++;
    else incorrect++;
    return {question:q.q, options:q.options, selected, answer:q.answer, explanation:q.explanation || ''};
  });
  const total=set.questions.length;
  const { error: saveError } = await adminDb.from('attempts').insert({
    user_id:req.user.id, question_set_id:set.id, score:correct, total, correct, incorrect, unanswered
  });
  if (saveError) return res.status(500).json({error:'Could not save result.'});
  res.json({score:correct,total,correct,incorrect,unanswered,review,official_key_url:set.official_key_url});
});

app.post('/api/admin/sets', requireUser, requireAdmin, async (req,res) => {
  const x=req.body || {};
  if (!Number.isInteger(Number(x.year)) || !x.session || !['Paper I','Paper II'].includes(x.paper) ||
      !x.set_code || !Array.isArray(x.questions) || !x.questions.length || !x.questions.every(cleanQuestion)) {
    return res.status(400).json({error:'Check year, session, paper, set code and question JSON. Each question needs four options and answer index 0–3.'});
  }
  const row={year:Number(x.year),session:String(x.session),paper:x.paper,set_code:String(x.set_code),
    duration_minutes:Math.min(300,Math.max(1,Number(x.duration_minutes)||150)),
    access:x.access==='paid'?'paid':'free',question_paper_url:x.question_paper_url||null,
    official_key_url:x.official_key_url||null,questions:x.questions,published:true,created_by:req.user.id};
  const {data,error}=await adminDb.from('question_sets').insert(row).select().single();
  if(error)return res.status(500).json({error:'Could not save question set.'});
  res.status(201).json(data);
});

app.delete('/api/admin/sets/:id', requireUser, requireAdmin, async (req,res) => {
  const {error}=await adminDb.from('question_sets').delete().eq('id',req.params.id);
  if(error)return res.status(500).json({error:'Could not delete set.'});
  res.json({ok:true});
});

app.post('/api/payments/order', requireUser, async (req,res) => {
  if(!razorpay)return res.status(503).json({error:'Payment gateway is not configured.'});
  const amount=Number(process.env.PREMIUM_PRICE_PAISE||49900);
  const order=await razorpay.orders.create({amount,currency:'INR',receipt:`pp_${req.user.id.slice(0,8)}_${Date.now()}`});
  const {error}=await adminDb.from('payments').insert({user_id:req.user.id,provider_order_id:order.id,amount_paise:amount,status:'created'});
  if(error)return res.status(500).json({error:'Could not record order.'});
  res.json({order_id:order.id,amount,currency:'INR',key_id:process.env.RAZORPAY_KEY_ID});
});

app.post('/api/payments/verify', requireUser, async (req,res) => {
  if(!razorpay)return res.status(503).json({error:'Payment gateway is not configured.'});
  const {razorpay_order_id,razorpay_payment_id,razorpay_signature}=req.body||{};
  if(!razorpay_order_id||!razorpay_payment_id||!razorpay_signature)return res.status(400).json({error:'Missing payment details.'});
  const expected=crypto.createHmac('sha256',process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
  if(!crypto.timingSafeEqual(Buffer.from(expected),Buffer.from(String(razorpay_signature))))return res.status(400).json({error:'Payment signature verification failed.'});
  const {data:payment,error}=await adminDb.from('payments').select('*').eq('provider_order_id',razorpay_order_id).eq('user_id',req.user.id).single();
  if(error||!payment)return res.status(404).json({error:'Payment order not found.'});
  if(payment.status==='paid')return res.json({ok:true});
  const {error:updateError}=await adminDb.from('payments').update({status:'paid',provider_payment_id:razorpay_payment_id}).eq('id',payment.id);
  if(updateError)return res.status(500).json({error:'Could not update payment.'});
  const until=new Date(Date.now()+365*24*60*60*1000).toISOString();
  const {error:profileError}=await adminDb.from('profiles').update({premium_until:until}).eq('id',req.user.id);
  if(profileError)return res.status(500).json({error:'Payment verified, but membership update failed. Contact support.'});
  res.json({ok:true,premium_until:until});
});

app.get('/api/attempts', requireUser, async (req,res) => {
  const {data,error}=await adminDb.from('attempts').select('id,question_set_id,score,total,correct,incorrect,unanswered,submitted_at').eq('user_id',req.user.id).order('submitted_at',{ascending:false}).limit(100);
  if(error)return res.status(500).json({error:'Could not load attempt history.'});
  res.json(data||[]);
});

const port=Number(process.env.PORT||3000);
app.listen(port,()=>console.log(`PrepPath CTET running on http://localhost:${port}`));
