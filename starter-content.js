/* =========================================================
   Default site text. Anything you haven't changed in the editor
   uses these words. Artworks and services live in Supabase.
   ========================================================= */

window.STARTER_SITE = {
  /* Home pictures. mode: order (first in your gallery order) | pick | recent | daily */
  featured: { mode: "order", ids: [] },
  profile: {
    name: "Rette",
    handle: "@rettesu",
    tagline: "Digital artist",
    intro: "Inked, moody character art in a dull palette: anime & humanoid characters, OCs, fanarts and yumeship pieces, drawn in heavy lines and muted colors.",
    avatar_path: "",
    stats: [
      { value: "5.0★", label: "VGen rating" },
      { value: "81", label: "reviews" },
      { value: "100%", label: "on-time" },
    ],
  },
  rules: {
    can: ["Anime / Humanoid characters", "Blood", "Yumeship", "Fanarts"],
    try: ["Furry", "Animals"],
    cannot: ["NSFW", "Mecha", "Gore / heavy gore"],
    general: [
      "Please provide references of your character, plus poses or mood descriptions.",
      "Surprise / Skeb commissions have no sketch approval, no updates and no revisions.",
      "Other commissions get a sketch preview for approval before I render.",
      "I'm a college student, so replies can sometimes be slow. Thank you for your patience!",
    ],
    /* Terms & conditions. tone: "" (plain list) | "yes" (allowed ✔) | "no" (not allowed ✕) */
    sections: [
      { title: "Revisions", tone: "", intro: "", items: [
        "Sketch previews (WIP updates) will be provided.",
        "Skeb / Surprise commissions: no revisions or approvals."], note: "" },
      { title: "Deadlines & delivery", tone: "", intro: "", items: [
        "At least 4 days for commissions with approval, counted from when I confirm the commission.",
        "Time varies depending on the queue."], note: "" },
      { title: "Refunds & communication", tone: "", intro: "", items: [
        "Refunds only if the commission is cancelled before significant work has begun.",
        "As I'm a college student, response times may occasionally be delayed."], note: "" },
      { title: "Clients may", tone: "yes", intro: "", items: [
        "Use my artwork as content", "Post the artwork on social media", "Use it as profile pictures or banners"], note: "" },
      { title: "Clients may not", tone: "no", intro: "", items: [
        "Use my artwork for AI", "Resell the artwork", "Claim the artwork as their own", "Use it commercially without credit"], note: "" },
      { title: "Intellectual property", tone: "", intro: "I keep full copyright and ownership. I may:",
        items: ["Display commissioned work in portfolios and social media", "Use the artwork for promotion"],
        note: "Unless the client requests otherwise." },
    ],
  },
  payment: {
    intro: "VGen commissions are paid 100% upfront. For commissions outside VGen, I follow a 50/50 rule, except Skeb / Surprise, which is 100% upfront.",
    terms: [
      "VGen commissions are paid through VGen, 100% upfront.",
      "Commissions outside VGen are paid through the methods below, using the 50/50 rule.",
      "Skeb / Surprise commissions outside VGen are 100% upfront.",
      "Double the price for each additional character.",
    ],
    /* commission process cards (Payment and Commission pages). pay: true = a payment step, it unlocks the next one */
    process_title: "Commission process",
    process_tagline: "Payment to unlock!",
    unlock_label: "Unlocks the next step",
    flows: [
      { title: "Regular commission", note: "Outside VGen · 50/50", steps: [
        { text: "You send your request", pay: false },
        { text: "Pay half", pay: true },
        { text: "I send you the sketch", pay: false },
        { text: "Revisions, if there are any", pay: false },
        { text: "Pay the other half", pay: true },
        { text: "You get the final artwork", pay: false },
      ] },
      { title: "Skeb / Surprise", note: "100% upfront · no sketch or revisions", steps: [
        { text: "You send your request", pay: false },
        { text: "Pay in full", pay: true },
        { text: "You get the final artwork", pay: false },
      ] },
    ],
    method_groups: [
      { label: "Local commissioners / clients", methods: "MariBank, GCash" },
      { label: "International clients", methods: "PayPal" },
    ],
    note: "",
    support_text: "Enjoying my art? Pick whichever way is easiest for you. Every bit helps me keep drawing!",
    paypal_email: "artofrette@gmail.com",
    support_button: "Buy me a Ko-fi",
    support_url: "https://ko-fi.com/rettesu",
    /* QR pictures are uploaded in the editor; a button only shows once it has a QR */
    support_qr: [
      { name: "MariBank", note: "", image_path: "" },
      { name: "GCash", note: "", image_path: "" },
    ],
  },
  /* screenshots from commissions outside VGen (uploaded in the editor) */
  proofs: {
    title: "Client proofs",
    intro: "Conversations and confirmations from commissions outside VGen.",
    items: [],
  },
  contact: {
    email: "artofrette@gmail.com",
    note: "For non-VGen clients, commission inquiries are discussed on my Gmail.",
    reply_note: "I'm a college student, so replies can sometimes be slow.",
    platforms: [
      { name: "VGen", url: "https://vgen.co/rettesu", desc: "Request or join the waitlist, with protected payments & reviews." },
      { name: "Ko-fi", url: "https://ko-fi.com/rettesu", desc: "Commission or support me with a tip." },
    ],
    socials: [
      { name: "VGen", handle: "rettesu", url: "https://vgen.co/rettesu" },
      { name: "Ko-fi", handle: "rettesu", url: "https://ko-fi.com/rettesu" },
      { name: "X / Twitter", handle: "@rettesu", url: "https://x.com/rettesu" },
      { name: "Instagram", handle: "@rettesu", url: "https://www.instagram.com/rettesu" },
      { name: "Facebook", handle: "Rette Arts", url: "https://www.facebook.com/people/Rette-Arts/61580146910843/" },
      { name: "DeviantArt", handle: "seishit", url: "https://www.deviantart.com/seishit" },
      { name: "YouTube", handle: "@rette", url: "https://www.youtube.com/@rette" },
      { name: "Pixiv", handle: "ID 70132892", url: "https://www.pixiv.net/en/users/70132892" },
    ],
  },
};
