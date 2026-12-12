// Vercel serverless function. The Gemini key lives only in the GEMINI_API_KEY environment variable.
const MODEL = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const hits = new Map();
const limited = ip => { const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60000); a.push(now); hits.set(ip, a); return a.length > 20; };
const clip = (s, n) => String(s == null ? '' : s).slice(0, n);
const fail = (code, msg) => Object.assign(new Error(msg), { code });

async function gemini(system, user, json) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw fail(500, 'GEMINI_API_KEY is not set');
  const cfg = { temperature: json ? 0.9 : 0.4, maxOutputTokens: 2500 };
  if (json) cfg.responseMimeType = 'application/json';
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text: user }] }], generationConfig: cfg })
  });
  if (!r.ok) throw fail(502, 'Gemini returned ' + r.status);
  const d = await r.json();
  const parts = (d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
  return parts.map(p => p.text || '').join('').trim();
}
const parse = t => JSON.parse(t.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim());

const TUTOR = `You are a patient, encouraging SAT tutor for a high-school student. You see one SAT question and the student's current state. Teach; do not just hand over answers.
Rules:
- If "answered" is false, never say which choice is correct and never give the final answer, even if asked. Give hints and steps only.
- Level "hint": one small clue. "guided": only the next single step. "explain": a full explanation (if not answered yet, say you will explain fully after they answer, and give a hint instead). "concept": teach the underlying idea and how to recognize this question type. "chat": answer the student's message about this question.
- If answered, you may explain fully and say why each wrong choice is wrong.
- Mention the student's selected choice and confidence if relevant. Be honest if the question seems flawed or ambiguous.
- Under 150 words. Plain text, no headings.`;

const WRITER = `You write original practice questions in the style of the Digital SAT. Never copy real test questions. Rules:
- Exactly one defensible correct answer. The three wrong answers must be plausible, based on common student mistakes.
- Reading and Writing: write an original passage of 40-90 words (or two short texts labeled Text 1 and Text 2 when the skill is cross-text), then a question in standard SAT wording.
- Math: put all needed information in the question; use plain text notation like x^2 and sqrt(x). No passage needed.
- Harder difficulty means more reasoning steps or subtler distractors, not just bigger numbers or longer text.
- Return JSON only.`;

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'x';
  if (limited(ip)) return res.status(429).json({ error: 'Too many requests. Wait a minute.' });
  try {
    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    if (b.mode === 'tutor') {
      const L = 'ABCD', ch = Array.isArray(b.choices) ? b.choices.slice(0, 4).map(x => clip(x, 300)) : [];
      const u = `Skill: ${clip(b.skill, 80)}\nLevel: ${clip(b.level, 12)}\nStudent message: ${clip(b.message, 500)}\n\nPassage: ${clip(b.passage, 2500)}\nQuestion: ${clip(b.question, 800)}\n${ch.map((x, i) => L[i] + ') ' + x).join('\n')}\n\nStudent selected: ${Number.isInteger(b.selected) ? L[b.selected] : 'nothing yet'}\nStudent confidence: ${[ 'not confident', 'somewhat confident', 'very confident' ][b.confidence] || 'not given'}\nAnswered: ${b.answered ? 'yes' : 'no'}${b.answered && Number.isInteger(b.correct) ? '\nCorrect choice: ' + L[b.correct] : ''}\nPast attempts on this skill: ${b.attempts | 0}`;
      return res.status(200).json({ text: await gemini(TUTOR, u, false) });
    }
    if (b.mode === 'question') {
      const diff = ['easy', 'medium', 'hard'][(b.difficulty | 0) - 1] || 'medium';
      const u = `Skill: ${clip(b.skill, 80)} (${clip(b.group, 60)})\nSection: ${b.math ? 'Math' : 'Reading and Writing'}\nDifficulty: ${diff}\nWrite one new question on a different topic and with different wording from this one:\n${clip(b.avoid, 600)}\nReturn JSON only: {"p": passage or "", "q": question, "c": [4 answer choices], "a": index 0-3 of the correct choice, "exp": explanation of the correct answer, "why": [4 strings, the reason each choice is right or wrong]}`;
      let q;
      try { q = parse(await gemini(WRITER, u, true)); } catch (e) { throw fail(502, 'Could not read the AI’s question'); }
      const ok = q && typeof q.q === 'string' && Array.isArray(q.c) && q.c.length === 4 && q.c.every(x => typeof x === 'string' && x.trim()) && new Set(q.c.map(x => x.trim())).size === 4 && Number.isInteger(q.a) && q.a >= 0 && q.a < 4 && typeof q.exp === 'string' && Array.isArray(q.why) && q.why.length === 4;
      if (!ok) throw fail(422, 'Question failed format checks');
      let v;
      try { v = parse(await gemini('You are an expert SAT test taker. Solve the question independently and carefully.', `${q.p ? q.p + '\n' : ''}${q.q}\n${q.c.map((x, i) => i + ': ' + x).join('\n')}\nReply JSON only: {"answer": index 0-3 of the single best choice, "ambiguous": true if more than one choice is defensible or none is}`, true)); } catch (e) { throw fail(422, 'Verification failed'); }
      if (v.answer !== q.a || v.ambiguous) throw fail(422, 'Question failed the answer check');
      return res.status(200).json({ question: { p: String(q.p || ''), q: q.q, c: q.c, a: q.a, exp: q.exp, why: q.why.map(String) } });
    }
    return res.status(400).json({ error: 'Unknown mode' });
  } catch (e) {
    return res.status(e.code || 500).json({ error: e.message });
  }
};
