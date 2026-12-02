// Tar emot offertförfrågningar och kontaktmeddelanden från formulären på hemsidan och mejlar dem via Resend.
// Formulären skiljs åt med fältet "typ" ("offert" eller "kontakt"); saknas det räknas det som offert.
// Kräver miljövariabeln RESEND_API_KEY i Vercel. OFFERT_TO och OFFERT_FROM kan sättas för att ändra mottagare/avsändare.

const TO = process.env.OFFERT_TO || "stockholmstragolv@mail.com";
const FROM = process.env.OFFERT_FROM || "Stockholms Trägolv <offert@stockholm3golv.se>";

const GOLVTYPER = [
  "Fiskbensparkett",
  "Chevron",
  "Slottsplank / breda plank",
  "Vet inte än – vill ha råd",
];

const ARENDEN = [
  "Boka visning i showroom",
  "Boka hembesök",
  "Fråga om golv eller läggning",
  "Annat",
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[0-9+()\-\s]{6,30}$/;

function clean(value, max, multiline = false) {
  if (typeof value !== "string") return "";
  const v = multiline ? value.replace(/\r\n?/g, "\n") : value.replace(/\s+/g, " ");
  return v.trim().slice(0, max);
}

function escapeHtml(s) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function validateOffert(body) {
  const data = {
    namn: clean(body.namn, 100),
    telefon: clean(body.telefon, 30),
    epost: clean(body.epost, 150),
    ort: clean(body.ort, 100),
    yta: clean(body.yta, 20),
    golvtyp: clean(body.golvtyp, 60),
    meddelande: clean(body.meddelande, 3000, true),
  };
  if (data.namn.length < 2) return { error: "Fyll i ditt namn." };
  if (!PHONE_RE.test(data.telefon)) return { error: "Fyll i ett telefonnummer vi kan nå dig på." };
  if (data.epost && !EMAIL_RE.test(data.epost)) return { error: "E-postadressen ser inte rätt ut." };
  if (data.golvtyp && !GOLVTYPER.includes(data.golvtyp)) data.golvtyp = "";
  return { data };
}

function validateKontakt(body) {
  const data = {
    namn: clean(body.namn, 100),
    telefon: clean(body.telefon, 30),
    epost: clean(body.epost, 150),
    arende: clean(body.arende, 60),
    meddelande: clean(body.meddelande, 3000, true),
  };
  if (data.namn.length < 2) return { error: "Fyll i ditt namn." };
  if (!data.telefon && !data.epost) return { error: "Fyll i telefon eller e-post så att vi kan svara dig." };
  if (data.telefon && !PHONE_RE.test(data.telefon)) return { error: "Telefonnumret ser inte rätt ut." };
  if (data.epost && !EMAIL_RE.test(data.epost)) return { error: "E-postadressen ser inte rätt ut." };
  if (data.meddelande.length < 2) return { error: "Skriv ett kort meddelande." };
  if (data.arende && !ARENDEN.includes(data.arende)) data.arende = "";
  return { data };
}

function isSpam(body) {
  // Dolt fält som bara robotar fyller i
  if (typeof body.foretag === "string" && body.foretag.trim() !== "") return true;
  // Formuläret skickat orimligt snabbt efter att sidan laddats
  const t = Number(body.t);
  if (Number.isFinite(t) && t > 0 && Date.now() - t < 3000) return true;
  return false;
}

const FORMS = {
  offert: {
    validate: validateOffert,
    describe: (d) => ({
      rubrik: "Ny offertförfrågan från hemsidan",
      subject: `Offertförfrågan: ${d.namn}${d.ort ? `, ${d.ort}` : ""}`,
      rows: [
        ["Namn", d.namn],
        ["Telefon", d.telefon],
        ["E-post", d.epost || "–"],
        ["Var ska golvet läggas", d.ort || "–"],
        ["Ungefärlig yta", d.yta ? `${d.yta} m²` : "–"],
        ["Typ av golv", d.golvtyp || "–"],
      ],
    }),
  },
  kontakt: {
    validate: validateKontakt,
    describe: (d) => ({
      rubrik: "Nytt meddelande från hemsidan",
      subject: `${d.arende || "Meddelande"}: ${d.namn}`,
      rows: [
        ["Namn", d.namn],
        ["Telefon", d.telefon || "–"],
        ["E-post", d.epost || "–"],
        ["Ärende", d.arende || "–"],
      ],
    }),
  },
};

function buildEmail(d, { rubrik, subject, rows }) {
  const text =
    `${rubrik}\n\n` +
    rows.map(([k, v]) => `${k}: ${v}`).join("\n") +
    `\n\nMeddelande:\n${d.meddelande || "–"}\n`;

  const htmlRows = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:6px 16px 6px 0;color:#5a4d40;white-space:nowrap;vertical-align:top">${escapeHtml(k)}</td>` +
        `<td style="padding:6px 0;color:#2b2119"><strong>${escapeHtml(v)}</strong></td></tr>`
    )
    .join("");
  const html =
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#2b2119">` +
    `<h2 style="font-family:Georgia,serif;font-weight:normal;margin:0 0 16px">${escapeHtml(rubrik)}</h2>` +
    `<table style="border-collapse:collapse">${htmlRows}</table>` +
    `<p style="margin:20px 0 6px;color:#5a4d40">Meddelande:</p>` +
    `<p style="margin:0;white-space:pre-wrap">${escapeHtml(d.meddelande || "–")}</p>` +
    (d.epost
      ? `<p style="margin:24px 0 0;color:#5a4d40;font-size:13px">Svara på det här mejlet så går svaret direkt till ${escapeHtml(d.namn)}.</p>`
      : "") +
    `</div>`;

  return { subject, text, html };
}

function wantsJson(req) {
  const accept = String(req.headers.accept || "");
  const type = String(req.headers["content-type"] || "");
  return accept.includes("application/json") || type.includes("application/json");
}

function respond(req, res, typ, status, payload) {
  if (wantsJson(req)) {
    res.status(status).json(payload);
    return;
  }
  // Utan JavaScript: skicka tillbaka besökaren till rätt formulär med ett besked
  const q = payload.ok ? `skickat=${typ}` : `fel=${typ}`;
  res.writeHead(303, { Location: `/?${q}#${typ}` });
  res.end();
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    res.status(405).json({ ok: false, error: "Endast POST." });
    return;
  }

  const body = req.body && typeof req.body === "object" ? req.body : {};
  const typ = body.typ === "kontakt" ? "kontakt" : "offert";
  const form = FORMS[typ];

  if (isSpam(body)) {
    respond(req, res, typ, 200, { ok: true });
    return;
  }

  const { data, error } = form.validate(body);
  if (error) {
    respond(req, res, typ, 400, { ok: false, error });
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error("RESEND_API_KEY saknas");
    respond(req, res, typ, 500, { ok: false, error: "Formuläret fungerar inte just nu. Ring oss gärna i stället." });
    return;
  }

  const { subject, text, html } = buildEmail(data, form.describe(data));
  const payload = { from: FROM, to: [TO], subject, text, html };
  if (data.epost) payload.reply_to = data.epost;

  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!r.ok) {
      console.error("Resend svarade", r.status, await r.text());
      respond(req, res, typ, 502, { ok: false, error: "Det gick inte att skicka just nu. Ring oss gärna i stället." });
      return;
    }
  } catch (e) {
    console.error("Kunde inte nå Resend", e);
    respond(req, res, typ, 502, { ok: false, error: "Det gick inte att skicka just nu. Ring oss gärna i stället." });
    return;
  }

  respond(req, res, typ, 200, { ok: true });
};

module.exports.GOLVTYPER = GOLVTYPER;
module.exports.ARENDEN = ARENDEN;
