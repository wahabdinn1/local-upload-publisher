import assert from "node:assert/strict";
import test from "node:test";
import { parseHubzMetadataMarkdown } from "./parser";
import { hasHubzKitChanged, hasHubzVideoChanged } from "./scanner";

const SAMPLE_METADATA = `# Publishing Kit: Wanita Pemerah Susu dan Anak Gadisnya (Engine B6)

- **Niche:** Kisah Islami / Teladan Sahabat (Indonesia)
- **Bahasa publikasi:** Indonesia (sesuai narasi video)

## 3. Lima Varian Judul (Bahasa Indonesia)

1. **Search intent utama:** \`Satu Kalimat Gadis Penjual Susu yang Membuat Khalifah Umar Menangis\`
2. **Judul klasik:** \`Kisah Wanita Pemerah Susu dan Anak Gadisnya: Tuhannya Umar Selalu Melihat\`
3. **Hook garis keturunan:** \`Dari Gadis Penjual Susu Jujur Lahir Khalifah Paling Adil\`

## 4. Caption Pendek Siap Tempel (Tanpa Timeline)

### YouTube Shorts
\`\`\`text
Kisah gadis penjual susu di Madinah yang menolak mencampur susu dengan air.

#KisahIslami #UmarBinKhattab #Shorts
\`\`\`

### TikTok / Instagram Reels
\`\`\`text
Satu kalimat dari gadis penjual susu ini membuat Khalifah Umar terdiam.

#KisahIslami #SejarahIslam
\`\`\`

**Tags backend YouTube Studio (dipisah koma):**
\`kisah gadis penjual susu, kisah umar bin khattab, dongeng islami\`

### Atribusi Audio Wajib (CC BY 3.0)
Sertakan baris kredit berikut di deskripsi YouTube:
\`\`\`text
SFX tuang air: "Pouring Water" oleh Quistard (Freesound #166824), lisensi CC BY 3.0.
\`\`\`

## 5. Pinned Comment

> Menurutmu hal apa yang paling membantu seseorang menjaga kejujuran?

---

## 6. Pre-Publish Checklist
`;

test("parseHubzMetadataMarkdown extracts titles, captions, tags, attribution, and pinned comment", () => {
  const kit = parseHubzMetadataMarkdown(SAMPLE_METADATA);
  assert.equal(kit.projectTitle, "Wanita Pemerah Susu dan Anak Gadisnya (Engine B6)");
  assert.equal(kit.language, "id");
  assert.equal(kit.titleVariants.length, 3);
  assert.equal(
    kit.titleVariants[0],
    "Satu Kalimat Gadis Penjual Susu yang Membuat Khalifah Umar Menangis"
  );
  assert.match(kit.youtubeCaption, /menolak mencampur susu/);
  assert.deepEqual(kit.youtubeHashtags, ["#KisahIslami", "#UmarBinKhattab", "#Shorts"]);
  assert.match(kit.socialCaption, /Khalifah Umar terdiam/);
  assert.match(kit.tiktokCaption, /Khalifah Umar terdiam/);
  assert.deepEqual(kit.tiktokHashtags, ["#KisahIslami", "#SejarahIslam"]);
  assert.deepEqual(kit.youtubeTags, [
    "kisah gadis penjual susu",
    "kisah umar bin khattab",
    "dongeng islami",
  ]);
  assert.match(kit.attributionText, /Quistard/);
  assert.match(kit.pinnedComment, /menjaga kejujuran/);
});

const SAMPLE_ENGLISH_METADATA = `# Publishing Kit — What Happens If Humans Disappear From Earth? (A5)

- **Niche:** Science "What If"
- **Publishing language:** English (matching video narration)

## 3. Five Research-Backed Title Variants

1. **Direct search intent:** \`What If All Humans Disappeared Tomorrow?\`
2. **Timeline hook:** \`Day 1 vs. 100 Years: Earth Without Humans\`

## 4. Short-Form Captions

### YouTube Shorts (Title + Short Description)
\`\`\`text
What happens to Earth if all humans vanished tomorrow.

#EarthWithoutHumans #WhatIf #Shorts
\`\`\`

### TikTok / Instagram Reels
\`\`\`text
If all 8 billion humans vanished tomorrow, nature wouldn't wait.

#EarthWithoutHumans #LifeAfterPeople
\`\`\`

**YouTube Studio Tags (backend metadata field, comma-separated):**
\`what if all humans disappeared, earth without humans, life after people\`

## 5. Pinned Comment

> What single trace of humanity lasts the longest?
`;

test("parseHubzMetadataMarkdown supports English publishing kits", () => {
  const kit = parseHubzMetadataMarkdown(SAMPLE_ENGLISH_METADATA);
  assert.equal(kit.language, "en");
  assert.equal(kit.projectTitle, "What Happens If Humans Disappear From Earth? (A5)");
  assert.equal(kit.titleVariants.length, 2);
  assert.deepEqual(kit.youtubeTags, [
    "what if all humans disappeared",
    "earth without humans",
    "life after people",
  ]);
  assert.match(kit.pinnedComment, /lasts the longest/);
});

test("hasHubzKitChanged detects edits in metadata.md kit and ignores unchanged JSON", () => {
  const original = parseHubzMetadataMarkdown(SAMPLE_METADATA);
  const storedJson = JSON.stringify(original);

  assert.equal(hasHubzKitChanged(storedJson, original), false);
  assert.equal(hasHubzKitChanged(null, null), false);
  assert.equal(hasHubzKitChanged(null, original), true);

  const edited = {
    ...original,
    titleVariants: ["Judul Baru Hasil Edit", ...original.titleVariants.slice(1)],
  };
  assert.equal(hasHubzKitChanged(storedJson, edited), true);
});

test("hasHubzVideoChanged detects re-rendered MP4 checksum changes and missing stored files", () => {
  assert.equal(hasHubzVideoChanged("abc123", "abc123", true), false);
  assert.equal(hasHubzVideoChanged("abc123", "def456", true), true);
  assert.equal(hasHubzVideoChanged("abc123", "abc123", false), true);
  assert.equal(hasHubzVideoChanged("abc123", null, true), false);
});

test("parseHubzMetadataMarkdown ignores inline backticks inside bold label (e.g. yt-package) and reads separate Instagram Reels heading", () => {
  const md = `# Publishing Kit: Ep 02 - Nabi Sulaiman AS
- **Bahasa publikasi:** Indonesia

## 3. Pilihan Judul YouTube Shorts (Clean Title vs Varian + Hashtag)

### Rekomendasi Utama: Clean Title
1. **Pasangan terbaik thumbnail (\`yt-package\` terverifikasi):** \`Kenapa Nabi Sulaiman Tersenyum di QS. An-Naml 19?\`
2. **Sudut kepemimpinan (nol duplikasi):** \`Raja Termegah di Bumi Tetap Rendah Hati di Lembah An-Naml\`

### Opsional: Judul + Hashtag Shorts
3. \`Kenapa Nabi Sulaiman Tersenyum di QS. An-Naml 19? #kisahnabi #shorts\`

---

## 4. Caption & Hashtag Lowercase Siap Tempel

### YouTube Shorts (Deskripsi)
\`\`\`text
Deskripsi YouTube Shorts.

#shorts #nabisulaiman
\`\`\`

### Instagram Reels (Baris 1 <=115 karakter)
\`\`\`text
Caption Instagram Reels terpisah.

#nabisulaiman #kisahnabi
\`\`\`

### Facebook Reels
\`\`\`text
Caption Facebook Reels terpisah.

#teladanislami #renunganharian
\`\`\`
`;
  const kit = parseHubzMetadataMarkdown(md);
  assert.equal(kit.titleVariants[0], "Kenapa Nabi Sulaiman Tersenyum di QS. An-Naml 19?");
  assert.equal(
    kit.titleVariants[1],
    "Raja Termegah di Bumi Tetap Rendah Hati di Lembah An-Naml"
  );
  assert.equal(
    kit.titleVariants[2],
    "Kenapa Nabi Sulaiman Tersenyum di QS. An-Naml 19? #kisahnabi #shorts"
  );
  assert.match(kit.instagramCaption, /Caption Instagram Reels terpisah/);
  assert.deepEqual(kit.instagramHashtags, ["#nabisulaiman", "#kisahnabi"]);
  assert.match(kit.facebookCaption, /Caption Facebook Reels terpisah/);
  assert.deepEqual(kit.facebookHashtags, ["#teladanislami", "#renunganharian"]);
  assert.match(kit.socialCaption, /Caption Instagram Reels terpisah/);
  assert.deepEqual(kit.socialHashtags, ["#nabisulaiman", "#kisahnabi"]);
});

test("parseHubzMetadataMarkdown supports ep06/ep07 format with yt-package candidates, split YT title/description, Facebook Page / Reels, and ## 4. Pinned Comment", () => {
  const md = `# Publishing Kit: Ep 07 - Nabi Musa AS: Terjepit di Tepi Laut Merah (Engine B6+)
- **Bahasa publikasi:** Indonesia

## 2. Riset Keyword Live & Verifikasi 3 Skill

- **\`yt-package\` (\`10\` kandidat -> Top 3):**
  1. **Dipilih:** \`Kisah Nabi Musa AS dan Firaun di QS Thaha 77 (Jalan Kering)\` (\`59\` karakter)
  2. Cadangan A: \`Kisah Nabi Musa AS dan Firaun: 1 Pukulan Tongkat di QS 20:77\` (\`60\` karakter)
  3. Cadangan B: \`Keyakinan Nabi Musa AS: Tuhanku Bersamaku (Asy-Syu'ara 62)\` (\`58\` karakter)

---

## 3. Judul & Caption Siap Tempel (Tanpa Timeline)

### YouTube Shorts (Judul Terpilih \`yt-package\` #1)
\`\`\`text
Kisah Nabi Musa AS dan Firaun di QS Thaha 77 (Jalan Kering)
\`\`\`

### YouTube Shorts (Deskripsi \`yt-seo\`)
\`\`\`text
Kisah Nabi Musa dan Firaun dimulai dari peti kayu kecil di Sungai Nil.

#shorts #nabimusa #lautmerah
\`\`\`

**Tags backend YouTube Studio (\`3/15\`, semua lowercase):**
\`kisah nabi musa, laut merah, firaun\`

### Instagram Reels (\`ig-caption\` Job A)
\`\`\`text
Di depan lautan lepas, di belakang pasukan berkuda.

#nabimusa #lautmerah
\`\`\`

### Facebook Page / Reels (\`fb-post-writer\` Opsi B, \`FB3\`, \`68\` karakter)
\`\`\`text
Di titik paling terjepit, kalimat apa yang paling menguatkan hatimu?
\`\`\`

### TikTok (\`tiktok-video-publishing\`)
\`\`\`text
Kisah Nabi Musa AS membelah Laut Merah saat terjepit pasukan Firaun.

#kisahnabimusa #lautmerah #kisahnabi
\`\`\`
- **Publish config (REACH):** Privacy: \`Public\` | Comments/Duet/Stitch: \`ON\`

---

## 4. Pinned Comment

> Di QS. Asy-Syu'ara: 62, Nabi Musa tetap tenang menjawab "Tuhanku bersamaku".

---

## 5. Pre-Publish Checklist
`;
  const kit = parseHubzMetadataMarkdown(md);
  assert.deepEqual(kit.titleVariants, [
    "Kisah Nabi Musa AS dan Firaun di QS Thaha 77 (Jalan Kering)",
    "Kisah Nabi Musa AS dan Firaun: 1 Pukulan Tongkat di QS 20:77",
    "Keyakinan Nabi Musa AS: Tuhanku Bersamaku (Asy-Syu'ara 62)",
  ]);
  assert.match(kit.youtubeCaption, /peti kayu kecil di Sungai Nil/);
  assert.doesNotMatch(kit.youtubeCaption, /Jalan Kering/);
  assert.deepEqual(kit.youtubeHashtags, ["#shorts", "#nabimusa", "#lautmerah"]);
  assert.match(kit.instagramCaption, /Di depan lautan lepas/);
  assert.deepEqual(kit.instagramHashtags, ["#nabimusa", "#lautmerah"]);
  assert.equal(
    kit.facebookCaption,
    "Di titik paling terjepit, kalimat apa yang paling menguatkan hatimu?"
  );
  assert.deepEqual(kit.facebookHashtags, []);
  assert.match(kit.tiktokCaption, /membelah Laut Merah saat terjepit pasukan Firaun/);
  assert.doesNotMatch(kit.tiktokCaption, /Publish config/);
  assert.deepEqual(kit.tiktokHashtags, ["#kisahnabimusa", "#lautmerah", "#kisahnabi"]);
  assert.match(kit.pinnedComment, /Tuhanku bersamaku/);
});
