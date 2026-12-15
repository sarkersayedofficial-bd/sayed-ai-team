# Phase 4B — AI Team Room এখন sidebar থেকে খুলবে

এই আপডেট Phase 4A-এর room-কে আসলে ব্যবহারযোগ্য করে। নতুন AI API যোগ করা হয়নি। Manager-এর বাক্য এখনো fixed workflow text, কোনো মডেলের উত্তর নয়।

## কী বদলেছে
- Sidebar-এ **AI Team Room** যোগ হয়েছে। আগের build-এ কোড ছিল, কিন্তু মেনুতে ছিল না।
- পেজের ভিতরে আটকে থাকা `\n` text সরিয়ে দেওয়া হয়েছে।
- Version সব জায়গায় **v1.1.0 / Phase 4B**।
- `supabase/schema.sql` থেকে duplicate `workspaces` block সরানো হয়েছে। আগের row মুছে যায় না।
- Room transcript Markdown হিসেবে export করা যায়।
- Project delete বা workspace reset করলে সেই user-এর সংশ্লিষ্ট Team Room message-ও মুছে যায়।
- JSON workspace backup-এ chat এখনো থাকে না। Room থেকে আলাদা export করতে হবে।

## 1. Backup
Supabase-এ কিছু চালানোর আগে Settings থেকে JSON backup নাও। Room history দরকার হলে আগে Team Room খুলে Export transcript করো — পুরনো live site-এ room unreachable থাকলে এই নতুন deploy-এর পরেও পুরনো message database-এ থাকবে, যদি আগে SQL চালানো থাকে।

## 2. Supabase SQL
নতুন environment variable লাগবে না।

1. Supabase Dashboard → SQL Editor → New query।
2. এই ZIP-এর `supabase/schema.sql` ফাইলের **সব** SQL paste করে Run করো।
3. Table Editor-এ `workspaces` এবং `ai_chat_messages` দুটোই আছে কি না দেখো।
4. Database → Replication-এ `ai_chat_messages` realtime publication-এ আছে কি না দেখো।
5. Authentication → Providers / Sign In-এ নতুন user sign-up বন্ধ আছে কি না আবার নিশ্চিত করো। Existing user delete কোরো না।

## 3. GitHub
Repository **Private** রাখো। এখন এটি public থাকলে Settings → General → Danger zone → Change visibility।

ZIP extract করে repository root-এর ভিতরের file replace করো। ZIP নিজে upload কোরো না। `.env.local` upload কোরো না।

বিশেষ করে এই file-গুলো বদলেছে:
- `src/App.tsx`
- `src/style.css`
- `index.html`
- `package.json`
- `supabase/schema.sql`
- `README.md`
- `AI_INTEGRATION_PLAN_BN.md`
- `PHASE_4B_SETUP_BN.md`

## 4. Cloudflare Pages
নতুন environment variable নেই। আগের দুটিই থাকবে:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

Build command: `npm run build`  
Output directory: `dist`

GitHub-এ push হলে deployment শেষ হওয়া পর্যন্ত অপেক্ষা করো। Browser cache hard refresh করো।

## 5. যাচাই
1. নিজের আগের account দিয়ে login করো। আগের project/task/memory আছে কি না দেখো।
2. Sidebar-এ **AI Team Room** দেখা যাচ্ছে কি না দেখো। সেটি খোলো।
3. একটি নির্দেশনা পাঠাও। Manager-এর নিচে “Workflow only” এবং একটি fixed বাংলা workflow বার্তা আসবে। সেটি AI-এর উত্তর নয়।
4. Next AI Member থেকে ChatGPT বেছে **Copy conversation to ChatGPT** চাপো।
5. ChatGPT-এর নিজের সাইটে prompt paste করে উত্তর নাও।
6. উত্তর room-এ paste করে **Add AI reply to room** চাপো।
7. **Export transcript** চাপলে একটি `.md` file নামবে।
8. একই account-এর অন্য tab-এ message দেখা যায় কি না দেখো।
9. পেজের উপর `\n` লেখা আর দেখা যাবে না। Settings-এ version line হবে `Sayed AI Team v1.1.0 · Phase 4B · Manual AI handoff`।

## Build
এই bundle pack করার আগে `npm run build` সফল হয়েছে। Cloudflare log-এও সফল deploy দেখে তারপর feature যাচাই করো।
