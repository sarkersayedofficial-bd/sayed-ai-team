# Sayed AI Team — সম্পূর্ণ Setup Guide (বাংলা)

এই নির্দেশনা GitHub Website, Supabase এবং Cloudflare Pages ব্যবহার করে V1 চালু করার জন্য। ধাপে ধাপে করুন। কোনো Secret Key GitHub-এ দেবেন না।

## আগে যা লাগবে
- GitHub account
- Supabase account
- Cloudflare account
- ZIP Extract করার সুবিধা
- Laptop/কম্পিউটার ব্যবহার করলে Upload সহজ হবে; ফোন থেকেও করা যায়, তবে অনেক ফাইল একসঙ্গে বাছাই করা কঠিন হতে পারে।

---

## ধাপ ১ — ZIP Extract
1. ZIP Extract করুন।
2. `sayed-ai-team-v1-cloud` ফোল্ডার খুলুন।
3. এর ভেতরে `index.html`, `package.json`, `src`, `public`, `supabase` ইত্যাদি দেখতে পাবেন।
4. GitHub-এ বাইরের ZIP বা বাইরের folder নয়—এই folder-এর **ভেতরের সব ফাইল ও folder** upload করবেন।

## ধাপ ২ — GitHub Website-এ Repository তৈরি
1. খুলুন: https://github.com/new
2. Repository name: `sayed-ai-team`
3. Description: `Private AI team workspace`
4. **Private** নির্বাচন করুন।
5. README, .gitignore বা License initialize করবেন না (ZIP-এ এগুলো/প্রয়োজনীয় ফাইল আছে)।
6. **Create repository** চাপুন।

### GitHub-এ ফাইল Upload
1. নতুন repository-তে **Add file → Upload files** চাপুন।
2. Extract করা `sayed-ai-team-v1-cloud` folder-এর ভেতরের সব file/folder drag-and-drop বা file picker দিয়ে নির্বাচন করুন।
3. `.env.example` upload হবে; `.env.local` থাকলে upload করবেন না। ZIP-এ `.env.local` থাকার কথা নয়।
4. নিচে Commit message লিখুন: `Upload Sayed AI Team V1`
5. **Commit directly to the main branch** রেখে **Commit changes** চাপুন।
6. Repository root-এ `package.json`, `index.html`, `src/`, `supabase/` দেখা যাচ্ছে কি না নিশ্চিত করুন।

> GitHub Website-এর browser upload-এ একবারে 100টি পর্যন্ত file এবং প্রতি file সর্বোচ্চ 25 MiB সীমা প্রযোজ্য। এই project bundle ছোট।

## ধাপ ৩ — Supabase Cloud Database
1. খুলুন: https://supabase.com/dashboard
2. **New project** চাপুন।
3. Organization নির্বাচন/তৈরি করুন।
4. Project name: `sayed-ai-team`
5. Database password তৈরি করে নিরাপদ password manager বা নিজের নিরাপদ জায়গায় রাখুন; GitHub-এ দেবেন না।
6. Region হিসেবে আপনার কাছাকাছি উপলব্ধ region বেছে নিন।
7. **Create new project** চাপুন এবং project প্রস্তুত হওয়া পর্যন্ত অপেক্ষা করুন।

### Database SQL চালানো
1. Supabase project খুলুন → **SQL Editor**।
2. **New query** চাপুন।
3. GitHub repository-র `supabase/schema.sql` ফাইল খুলুন।
4. পুরো SQL copy করে SQL Editor-এ paste করুন।
5. **Run** চাপুন।
6. সফল হলে Table Editor-এ `workspaces` table আছে কি না দেখুন।

### Project URL ও Publishable Key সংগ্রহ
1. Supabase → **Project Settings → API** বা **API Keys** খুলুন।
2. Project URL কপি করুন।
3. `publishable` key কপি করুন; পুরোনো UI হলে `anon` public key ব্যবহার করা যায়।
4. **service_role** বা secret key কখনো frontend, GitHub, `.env.local`, Cloudflare-এর `VITE_` variable-এ দেবেন না।

## ধাপ ৪ — Cloudflare Pages-এ Deploy
1. খুলুন: https://dash.cloudflare.com/
2. **Workers & Pages → Create application → Pages → Connect to Git** নির্বাচন করুন। (Dashboard-এর UI অনুযায়ী বোতামের নাম সামান্য ভিন্ন হতে পারে।)
3. GitHub authorize/অনুমতি চাইলে GitHub-এ নিশ্চিত করুন।
4. `sayed-ai-team` repository নির্বাচন করুন।
5. Framework preset: **Vite**
6. Production branch: `main`
7. Root directory: ফাঁকা রাখুন (repository root-এ package.json থাকলে)।
8. Build command: `npm run build`
9. Build output directory: `dist`
10. **Save and Deploy** চাপুন।

### Environment Variables যোগ
Cloudflare Pages project → **Settings → Environment variables** (কিছু UI-তে Variables and Secrets) → Production-এ যোগ করুন:

- `VITE_SUPABASE_URL` = Supabase Project URL
- `VITE_SUPABASE_ANON_KEY` = Supabase publishable key / legacy anon public key

তারপর নতুন deployment চালান: **Deployments → Retry deployment** অথবা নতুন commit push করলে automatic deploy হবে। Preview environment ব্যবহার করলে প্রয়োজন অনুযায়ী একই দুই variable Preview-তেও যোগ করুন।

## ধাপ ৫ — Supabase Auth URL সেটিংস
1. Cloudflare deploy শেষ হলে আপনার `https://....pages.dev` address কপি করুন।
2. Supabase → **Authentication → URL Configuration** খুলুন।
3. **Site URL**-এ deployed Pages URL দিন।
4. **Redirect URLs**-এ অন্তত যোগ করুন:
   - `https://YOUR-PROJECT.pages.dev/**`
   - `http://localhost:5173/**` (শুধু local development করলে)
5. Save করুন। `YOUR-PROJECT`-এর জায়গায় নিজের আসল Pages hostname বসাবেন।

## ধাপ ৬ — Live Test
1. Deployed website খুলুন।
2. Supabase Auth Users-এ আগে থেকে তৈরি করা নিজের account দিয়ে Login করুন। Public sign-up বন্ধ রাখুন।
3. Email confirmation চালু থাকলে inbox থেকে confirm করুন।
4. Sign in করুন।
5. একটি test project ও memory entry তৈরি করুন।
6. App-এর cloud sync indicator `Synced to cloud` দেখানো পর্যন্ত অপেক্ষা করুন।
7. অন্য device-এ একই website খুলে একই account দিয়ে sign in করুন।
8. test project ও memory দেখা যাচ্ছে কি না পরীক্ষা করুন।
9. না দেখালে আর data যোগ করবেন না; error message/screenshot সংরক্ষণ করুন।

---

## AI Account Connection ও Auto Reply সম্পর্কে গুরুত্বপূর্ণ সীমা

এই V1 bundle-এ ChatGPT, Claude, Gemini, Perplexity-এর consumer website account-এ sign-in করিয়ে তাদের উত্তর স্বয়ংক্রিয়ভাবে Dashboard-এ আনার integration নেই। এখানে Manual Handoff: prompt copy → AI app/site-এ পাঠানো → response paste করে project-এ save করা যায়।

ভবিষ্যতে সরাসরি Dashboard থেকে প্রশ্ন পাঠিয়ে উত্তর ফেরত আনতে হলে সংশ্লিষ্ট Provider-এর অনুমোদিত API বা সমর্থিত OAuth/connector লাগবে। সাধারণ ChatGPT/Claude/Gemini/Perplexity subscription login নিজে থেকেই API access দেয় না; API billing/limits আলাদা হতে পারে। Provider-এর consumer website-এ গোপনে automation/scraping করে উত্তর পড়ার ওপর নির্ভর করা হবে না।

কোনো Provider-এর official sign-in/connector যদি নির্দিষ্ট use case অনুমোদন করে, সেটি আলাদাভাবে যাচাই করে যুক্ত করতে হবে। কোনো AI account password এই app-এ সংরক্ষণ করবেন না।

## নিরাপত্তা ও অনুমতি
- GitHub repository Private রাখুন।
- `.env.local`, password, service_role/secret key কখনো GitHub-এ commit করবেন না।
- Supabase RLS বন্ধ করবেন না।
- এই V1 কোনো GitHub file edit, commit, push, merge বা deploy নিজে করে না।
- Proposal approve করলেও execution অনুমোদিত হয় না; V1 proposal-only।
- নিয়মিত app থেকে JSON backup export করে নিরাপদে রাখুন।
- Free plan-এর quota, inactivity pause ও provider policy বদলাতে পারে; $0 forever guarantee নয়।

## Build পরীক্ষা (ঐচ্ছিক, কিন্তু Deploy-এর আগে ভালো)
Node.js 20.19+ বা 22.12+ থাকলে project folder-এ terminal খুলে চালান:

```bash
npm install
npm run build
```

শেষে `dist` folder তৈরি হলে build সফল। এই ZIP তৈরির পরিবেশে dependency install timeout হয়েছিল; তাই এখানে production build সফল হয়েছে বলে দাবি করা হচ্ছে না। Cloudflare build log-এ error এলে error text/screenshot দিন।
