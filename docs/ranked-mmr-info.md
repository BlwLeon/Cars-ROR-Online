## 📨 Message 1 of 2

# 🏆 Ranked – how MMR works

**Everyone starts at 1000 MMR.**

**1. Points per race** (FFA and 2v2)
🥇 15 · 🥈 11 · 🥉 7 · 4th 2
If you DNF, you keep the points of the place the game gave you. Not being in the race at all = 0.
In 2v2 your two scores are added together for the team (1st + 4th = 17 loses narrowly to 2nd + 3rd = 18).

**2. Final placement**
After all races (default 8), everyone is ranked by total points (2v2: team points). Equal points = equal place.

**3. MMR change**
Every player is compared with every opponent, one pair at a time (2v2: team vs. team, using the team's average MMR):
• Beat someone **stronger** than you → big gain
• Beat someone **weaker** than you → small gain
• Lose to someone **weaker** → big loss
• Lose to someone **stronger** → small loss
• A **clear** win (big point gap) counts up to 50% more than a narrow one

**Your first 5 events count double**, so new players get to their real level fast.

-----

## 📨 Message 2 of 2

# 📊 Examples (after placement, 8 races, everyone at 1000)

**FFA, close event** (85 / 75 / 65 / 55 points)
🥇 **+18** · 🥈 **+6** · 🥉 **−6** · 4th **−18**

**FFA, one player dominates** (120 / 72 / 56 / 32)
🥇 **+21** · 🥈 **+6** · 🥉 **−7** · 4th **−20**

**Same close event, but the 700 player wins**
🥇 700 → **+30** (big upset bonus)

**Same close event, but the 1300 player wins**
🥇 1300 → only **+5** (they were expected to win)

**2v2, 150 vs. 130 team points**
Winners **+17** each · Losers **−17** each

# 🎖️ Ranks
🟫 Bronze  0 – 899
⬜ Silver  900 – 1099
🟨 Gold  1100 – 1299
🟦 Platinum  1300 – 1499
💎 Diamond  1500+

New members are **Placement** until their first rated event.

*`/mmr` shows your rating, rank and stats · `/leaderboard` shows the top 20.*

-----

<details><summary>For the curious: the exact formula</summary>

For player i against each opponent j:
expected E = 1 / (1 + 10^((R_j − R_i) / 400))
result S = 1 (more points), 0.5 (equal), 0 (fewer)
margin M = 1 + 0.5 × min(1, point gap / max. possible gap)
ΔMMR = K / (N − 1) × Σ M × (S − E)
K = 64 for the first 5 events, then 32. N = number of players (or teams).

</details>
