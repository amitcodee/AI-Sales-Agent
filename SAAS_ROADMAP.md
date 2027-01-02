# SaaS Roadmap

Likha gaya: 2026-12-30. Yeh list batati hai ki is app ko SaaS banane se pehle kya-kya jodna hai, taaki koi kami na rahe.

Sabse badi kami: app abhi ek hi business ke liye bana hai — ek company profile, ek mail account, ek WhatsApp number, ek settings table. Baaki sab features isi ke upar tikenge, isliye pehle yeh, phir baaki.

## 1. Zaroori (inke bina SaaS nahi chalega)

| Feature | Abhi kya hai | Kya chahiye |
|---|---|---|
| Alag-alag customer accounts (multi-tenant) | Sab leads, emails, settings ek hi jagah | Har customer ka apna "workspace"; har table mein workspace id, taaki ek ka data doosre ko kabhi na dikhe |
| Sign up aur login | Sirf admin ka password | Khud sign up, email verify, password reset, Google login |
| Team aur roles | Admin user | Owner, member; team ko invite karna |
| Har customer ka apna mail account | Ek Gmail SMTP/IMAP | Har workspace apna Gmail/Outlook "Connect" button se jode (OAuth), password type kiye bina |
| Har customer ka apna WhatsApp | Ek session `sales-agent` | Har workspace ka apna QR aur apna session |
| Plans aur billing | Kuch nahi | Free trial, plan ke hisaab se limit (leads, emails per day), Stripe/Razorpay se subscription |
| Har workspace ki apni limits aur jobs | Scheduler poore app ke liye ek baar chalta hai | Har workspace ka apna sending window, time zone, daily limit, aur jobs ki queue |

## 2. Email pahunchne ke liye (customer isi ke paise dega)

- Domain check: customer ke domain ka SPF, DKIM, DMARC jaanch kar batana ki kya galat hai.
- Warm-up: naye mail account par dheere-dheere sankhya badhana (5, 10, 20… per day).
- Kai mail accounts mein baant kar bhejna, taaki ek account par bojh na pade.
- Bounce aur spam shikayat par apne aap rokna: bounce rate zyada ho to us workspace ki sending band.
- Unsubscribe link (abhi sirf "reply unsubscribe" hai) aur ek saanjhi "kabhi mat bhejo" list.
- Open aur click tracking (chalu/band karne ke option ke saath).

## 3. Product ko bechne layak banane wale features

- Onboarding wizard: sign up ke baad 4 step — company, kya bechte ho, kise bechna hai, mail jodo.
- Har customer ke liye alag pitch: abhi prompts "freelance web designer" ke liye likhe hain (`backend/src/services/ollama.js`); har workspace ki service, tone aur offer se email banne chahiye.
- Sequence editor: kitne follow-up, kitne din baad, kaun sa text — customer khud badal sake.
- A/B test: do subject ya do email, kaun zyada reply laya.
- Reply inbox mein jawab dena, aur AI se jawab ka draft.
- Meeting link (Calendly/Google Calendar) positive reply par.
- Reports: har campaign, shehar aur business type ka reply rate.
- CRM se jodna: HubSpot, Pipedrive, Google Sheets, webhook, Zapier.

## 4. SaaS ke maalik ke liye

- Super admin panel: saare customers, unka usage, plan, unhe band/chalu karna.
- AI ka kharch: har workspace ne kitne tokens kharch kiye, plan ke hisaab se limit.
- Galat istemal rokna: naye account par kam limit, spam jaisa text pakadna, shikayat par account rokna. Ek customer ka spam sabke IP aur domain ko kharab kar sakta hai.
- Monitoring: error alerts, backups, job fail hone par suchna.

## 5. Kanoon aur bharosa

- Terms, Privacy Policy, aur customers ke liye "acceptable use" niyam.
- CAN-SPAM (US) aur GDPR (Europe): bhejne wale ka pata, unsubscribe, data delete karne ki request.
- Customer apna data export aur account delete kar sake.
- Audit log: kisne kya badla.

## Do jokhim jo SaaS mein bade ho jaate hain

- WhatsApp: OpenWA unofficial hai. Apne number par yeh apna jokhim hai, par SaaS mein customers ke number ban honge aur shikayat maalik tak aayegi. Bechne ke liye official WhatsApp Business API ka raasta bhi rakhna padega.
- AI model: chhota `qwen2.5:3b` prompt ke baareek rules chhod deta hai (30/12/2026 ke live emails mein dikha: bina saboot ki tareef, do sawal, ek hi paragraph). Paise dene wale customers ke liye behtar model aur email ki jaanch zaroori hai.

## Kis kram mein banayein

1. Multi-tenant + sign up/login (sabse bada kaam, baaki sab isi par).
2. Har workspace ka apna mail (OAuth) aur WhatsApp session.
3. Workspace ke hisaab se pitch/prompts aur onboarding.
4. Plans, limits aur billing.
5. Deliverability (domain check, warm-up, unsubscribe link).
6. Super admin, abuse control, kanooni pages.
7. Baaki: sequence editor, A/B test, CRM, reports.

## SaaS ke liye jo pehle se taiyaar hai

- WhatsApp sirf QR scan se judta hai; server ka address aur key backend ke environment mein hain (`OPENWA_URL`, `OPENWA_API_KEY`), user ko nahi dikhte.
- Mail, WhatsApp aur AI ke passwords/keys database mein encrypt hokar rehte hain (`backend/src/services/connections.js`).
- Jobs backend ke apne scheduler se chalte hain (`backend/src/services/scheduler.js`), n8n zaroori nahi.
