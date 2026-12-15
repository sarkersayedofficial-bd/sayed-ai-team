# Phase 4A — AI Team Room setup (বাংলা)

এই আপডেটে Sayed AI Team-এ একটি unified Group Chat / AI Team Room যোগ হয়েছে।

## কী কাজ করবে
- একই Project-এর আলাদা Team Room থাকবে।
- User, Sayed AI Manager এবং ChatGPT / Gemini / Claude / Perplexity নামে message দেখা যাবে।
- Supabase Realtime চালু থাকলে একই account-এর অন্য tab/device-এ message live sync হবে।
- Manager নতুন নির্দেশনার পরে কোন AI-কে আগে কাজ দিতে হবে তা UI-তে দেখায়।
- নির্বাচিত AI-এর জন্য আগের আলোচনা + Shared Memory মিশিয়ে handoff prompt তৈরি ও Copy করা যাবে।
- AI-এর আসল website-এ prompt paste করে পাওয়া উত্তর Room-এ paste করলে সেই AI member-এর নামে save হবে।
- Project অনুযায়ী conversation আলাদা থাকবে।

## গুরুত্বপূর্ণ সীমাবদ্ধতা
এটি API-ভিত্তিক autonomous AI-to-AI integration নয়। সাধারণ Gmail দিয়ে ChatGPT/Gemini/Claude/Perplexity-তে login থাকলেই Sayed AI Team তাদের private chat স্বয়ংক্রিয়ভাবে পড়তে বা নিয়ন্ত্রণ করতে পারে না। এই Phase-এ provider response manual handoff-এ আসে। Manager message-গুলো workflow/status message; কোনো hosted LLM নিজে থেকে তৈরি করে না।

## 1. Supabase SQL
1. Supabase Dashboard → SQL Editor → New query।
2. আপডেটেড ZIP-এর `supabase/schema.sql` ফাইলের সম্পূর্ণ SQL paste করো।
3. Run চাপো। আগের `workspaces` table/policies নিরাপদে recreate করার বদলে `create if not exists`/policy drop-create pattern ব্যবহার করা হয়েছে; existing workspace JSON data delete করা হয় না।
4. `public.ai_chat_messages` table তৈরি হয়েছে কি না Table Editor-এ যাচাই করো।
5. Supabase Database → Replication-এ `ai_chat_messages`-এর Realtime publication enabled আছে কি না যাচাই করো। SQL script নিজেই `supabase_realtime` publication-এ table যোগ করার চেষ্টা করে।

## 2. GitHub-এ আপডেট
ZIP extract করে repository-এর root folder-এর ভেতরের contents upload/replace করো। বিশেষ করে:
- `src/App.tsx`
- `src/style.css`
- `supabase/schema.sql`
- `PHASE_4A_SETUP_BN.md`

অন্য existing files-ও ZIP-এ একই version-এ আছে; পুরো project replace করলে `.env.local` যেন upload না হয়। `.env.example` রাখা যাবে। Repository Private রাখবে।

## 3. Cloudflare Pages
এই update-এ নতুন environment variable বা API key লাগবে না।
- GitHub update push করার পর Cloudflare Pages deployment শেষ হওয়া পর্যন্ত অপেক্ষা করো।
- Build command: `npm run build`
- Output directory: `dist`

## 4. Test checklist
1. Site-এ নিজের আগের account দিয়ে login করো।
2. Sidebar → AI Team Room খোলো।
3. একটি message পাঠাও।
4. Next AI Member হিসেবে ChatGPT নির্বাচন করে “Copy conversation to ChatGPT” চাপো।
5. ChatGPT website-এ নিজে prompt paste করে উত্তর নাও।
6. উত্তর “Paste ChatGPT response” box-এ দিয়ে “Add AI reply to room” চাপো।
7. Gemini নির্বাচন করে একইভাবে পরের handoff করো।
8. একই account দিয়ে অন্য browser tab/device-এ login করে live message sync পরীক্ষা করো।
9. অন্য account দিয়ে পরীক্ষা করলে এই user-এর message দেখা যাবে না—RLS সেটি আটকায়।

## Build verification
এই ZIP তৈরির পরিবেশে `npm install` timeout হওয়ায় আমি production build সফল হয়েছে বলে দাবি করছি না। GitHub/Cloudflare deploy-এর আগে local বা Cloudflare build log-এ `npm run build` সফল হয়েছে কি না নিশ্চিত করবে। Build error এলে সম্পূর্ণ error log পাঠাবে।
