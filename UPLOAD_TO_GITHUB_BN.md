# GitHub Website-এ Sayed AI Team আপলোড — বাংলা গাইড

## ১) ZIP Extract
- `sayed-ai-team-v1-final.zip` Extract করো।
- Extract করা `sayed-ai-team-v1-cloud` ফোল্ডার খুলবে।
- ওই ফোল্ডারের ভেতরের সব ফাইল ও ফোল্ডার আপলোড করতে হবে; পুরো ZIP বা বাইরের parent folder নয়।

## ২) Repository তৈরি
1. https://github.com/new খোলো এবং GitHub-এ sign in করো।
2. Repository name: `sayed-ai-team`
3. Visibility: `Private` নির্বাচন করো।
4. Add a README, .gitignore, license—কোনোটিই আগে থেকে নির্বাচন কোরো না।
5. `Create repository` চাপো।

## ৩) ফাইল আপলোড
1. নতুন repository-র মূল পেজে `Add file` → `Upload files` চাপো।
2. Extract করা ফোল্ডারের ভেতরের সব ফাইল ও ফোল্ডার upload area-তে drag-and-drop করো। চাইলে `choose your files` দিয়ে ফাইল নির্বাচন করো।
3. নিশ্চিত হও যে root-এ `package.json`, `index.html`, `README.md`, `.gitignore`, `.env.example` দেখা যাচ্ছে এবং `src/`, `supabase/`, `public/` ফোল্ডারগুলোও এসেছে।
4. Commit message: `Add Sayed AI Team v1 final base`
5. `Commit changes` চাপো।

GitHub Website-এ একবারে সর্বোচ্চ ১০০টি ফাইল এবং প্রতিটি ফাইল সর্বোচ্চ ২৫ MiB আপলোড করা যায়। ১০০টির বেশি হলে subfolder ধরে কয়েক দফায় upload করো।

## ৪) যেগুলো কখনো আপলোড করবে না
- `.env.local`
- কোনো Supabase `service_role` / secret key
- কোনো AI provider secret/API key

`.env.example` আপলোড করা নিরাপদ; এতে শুধু placeholder variable names থাকবে।

## ৫) আপলোডের পর যাচাই
Repository-র মূল পেজে অন্তত এগুলো দেখতে হবে:
- `src/`
- `public/`
- `supabase/`
- `.env.example`
- `.gitignore`
- `index.html`
- `package.json`
- `README.md`

`src/App.tsx` এবং `supabase/schema.sql` খুলে দেখা যাবে। এরপর Supabase project তৈরি, SQL run, environment variables এবং Cloudflare Pages deployment আলাদা ধাপ। শুধু GitHub-এ upload করলেই app live বা cloud database connected হবে না।

## Official visual guide
GitHub-এর অফিসিয়াল নির্দেশনা ও screenshots: https://docs.github.com/en/repositories/working-with-files/managing-files/adding-a-file-to-a-repository
