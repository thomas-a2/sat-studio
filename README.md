# SAT Practice Studio

Static app (`index.html`) plus one serverless function (`api/ai.js`) that keeps the Gemini key private.

## Deploy
1. Put these files in a GitHub repo (keep the `api` folder).
2. In Vercel: Add New > Project > import the repo > Deploy.
3. Project Settings > Environment Variables: add `GEMINI_API_KEY` (your key from aistudio.google.com).
   Optional: `GEMINI_MODEL` (default `gemini-flash-latest`).
4. Deployments > Redeploy so the new variable takes effect.

Never put the key in any file. If it leaks, delete it in AI Studio and make a new one.
Without a key or when the AI is unreachable, the app still works with its built-in tutor and generators.
