# ORBIT SNAP — Reflex Arcade Web Game (Global Leaderboard Edition)

A fast-paced, zero-dependency, one-tap reflex arcade web game built with HTML5 Canvas, Web Audio API, Tailwind CSS, and a Vercel Serverless + Upstash Redis global leaderboard.

## Quick Deploy Guide (GitHub + Vercel + Global Leaderboard)

1. **Upload to GitHub**: Create a new GitHub repo and push all files in this folder (`index.html`, `api/leaderboard.js`, `package.json`, `vercel.json`, `README.md`, `.gitignore`).
2. **Deploy on Vercel**: Go to [vercel.com/new](https://vercel.com/new), import your GitHub repo, leave Framework Preset as **Other**, and click **Deploy**.
3. **Connect Global Database (Upstash Redis — Free)**:
   - Open your project on Vercel → **Storage** tab → **Create Database** → select **Upstash Redis** (Marketplace) → click **Create** and **Connect** it to your project.
4. **Set Your Secret Owner PIN**:
   - Go to **Settings → Environment Variables** in Vercel.
   - Add `ADMIN_PIN` with your secret PIN (e.g. `7391`).
5. **Redeploy**: Go to **Deployments** → click `...` on the latest deployment → **Redeploy**.

## Owner-Only Reset
- Tap the **🏆 LEADERBOARD** title **5 times** (or press `Ctrl + Shift + A` on PC) and enter your `ADMIN_PIN` to reset a single category or all leaderboards globally.
