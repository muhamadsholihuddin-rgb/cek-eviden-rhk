// Cek Eviden RHK Tahunan — membaca folder Google Drive publik (dibuka lewat tautan)
// tanpa login dan tanpa kunci API, lewat tampilan folder tertanam (embeddedfolderview).
// Tidak ada data pengguna yang disimpan.

const MAX_FOLDERS = 250;
const MAX_FILES = 3000;
const MAX_DEPTH = 7;
const CONCURRENCY = 6;

function extractFolderId(input) {
  if (!input) return null;
  const s = String(input).trim();
  const patterns = [
    /drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{10,})/,
    /drive\.google\.com\/embeddedfolderview\?id=([A-Za-z0-9_-]{10,})/,
    /[?&]id=([A-Za-z0-9_-]{10,})/,
    /^([A-Za-z0-9_-]{20,})$/,
  ];
  for (const p of patterns) {
    const m = s.match(p);
    if (m) return m[1];
  }
  return null;
}

function decodeHtml(s) {
  return String(s || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .trim();
}

// Kenali nomor RHK 1-9 dari nama folder/berkas.
// Contoh: "RHK 1", "RHK1", "rhk-3", "1. Melaksanakan ...", "8.3 ...", "5) ...", "9 - ..."
function detectRhk(name) {
  if (!name) return null;
  const s = String(name);
  let m = s.match(/(?:^|[^A-Za-z])RHK\s*[-_. ]?\s*([1-9])(?!\d)/i);
  if (m) return Number(m[1]);
  m = s.match(/^\s*(?:folder\s*)?([1-9])(?:\s*[.)]\s*\d+)?\s*[.)\-–—:]\s*\S/i);
  if (m) return Number(m[1]);
  return null;
}

function parseFolderHtml(html) {
  const titleMatch = html.match(/<title>([^<]*)<\/title>/i);
  const title = titleMatch ? decodeHtml(titleMatch[1]) : '';
  const entries = [];
  const entryRe =
    /<div class="flip-entry" id="entry-([A-Za-z0-9_-]+)"[\s\S]*?<a href="([^"]+)"[\s\S]*?<div class="flip-entry-title">([^<]*)<\/div>[\s\S]*?<div class="flip-entry-last-modified"><div>([^<]*)<\/div>/g;
  let m;
  while ((m = entryRe.exec(html)) !== null) {
    const [, id, href, rawTitle, modified] = m;
    const isFolder = /\/drive\/folders\//.test(href) || /embeddedfolderview/.test(href);
    entries.push({
      id,
      name: decodeHtml(rawTitle),
      url: decodeHtml(href).replace(/\?usp=drive_web$/, ''),
      isFolder,
      modified: decodeHtml(modified),
    });
  }
  return { title, entries };
}

async function fetchFolder(id) {
  const url = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(id)}#list`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; CekEvidenRHK/1.0)' },
    redirect: 'follow',
  });
  if (!res.ok) {
    const err = new Error(`Drive menjawab ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const html = await res.text();
  return parseFolderHtml(html);
}

async function crawl(rootId) {
  const perRhk = {};
  for (let i = 1; i <= 9; i++) perRhk[i] = { count: 0, files: [] };
  const unknown = [];
  const excludedOtherYear = [];
  const inaccessible = [];
  let foldersVisited = 0;
  let totalFiles = 0;
  let truncated = false;
  let rootTitle = '';

  // Antrean folder: {id, path, rhkInduk, depth, isRoot}
  const queue = [{ id: rootId, path: '', rhkInduk: null, depth: 0, isRoot: true }];
  const seenFolders = new Set();

  async function processFolder(job) {
    if (seenFolders.has(job.id)) return;
    seenFolders.add(job.id);
    foldersVisited++;
    let data;
    try {
      data = await fetchFolder(job.id);
    } catch (e) {
      if (job.isRoot) throw e;
      inaccessible.push({ path: job.path || job.id, status: e.status || 0 });
      return;
    }
    if (job.isRoot) {
      rootTitle = data.title;
      // Folder akar sendiri bisa bernama RHK tertentu, mis. "RHK 9 Desember 2026".
      if (job.rhkInduk == null) job.rhkInduk = detectRhk(data.title);
    }
    for (const entry of data.entries) {
      const entryPath = job.path ? `${job.path} / ${entry.name}` : entry.name;
      if (entry.isFolder) {
        if (job.depth >= MAX_DEPTH || foldersVisited + queue.length >= MAX_FOLDERS) {
          truncated = true;
          continue;
        }
        queue.push({
          id: entry.id,
          path: entryPath,
          rhkInduk: detectRhk(entry.name) ?? job.rhkInduk,
          depth: job.depth + 1,
          isRoot: false,
        });
      } else {
        if (totalFiles >= MAX_FILES) {
          truncated = true;
          continue;
        }
        totalFiles++;
        const file = {
          name: entry.name,
          url: entry.url,
          path: job.path,
          modified: entry.modified,
        };
        // Berkas yang namanya menyebut tahun lain di luar 2026 tidak dihitung.
        const years = [...entry.name.matchAll(/(?:^|\D)(20\d{2})(?!\d)/g)].map((x) => x[1]);
        if (years.length && !years.includes('2026')) {
          excludedOtherYear.push(file);
          continue;
        }
        const rhk = job.rhkInduk ?? detectRhk(entry.name);
        if (rhk >= 1 && rhk <= 9) {
          perRhk[rhk].count++;
          perRhk[rhk].files.push(file);
        } else {
          unknown.push(file);
        }
      }
    }
  }

  // Proses antrean dengan konkurensi terbatas; folder baru ditambahkan sambil jalan.
  let active = 0;
  await new Promise((resolve, reject) => {
    let settled = false;
    const pump = () => {
      if (settled) return;
      while (active < CONCURRENCY && queue.length) {
        const job = queue.shift();
        active++;
        processFolder(job)
          .then(() => {
            active--;
            pump();
          })
          .catch((e) => {
            if (!settled) {
              settled = true;
              reject(e);
            }
          });
      }
      if (active === 0 && queue.length === 0 && !settled) {
        settled = true;
        resolve();
      }
    };
    pump();
  });

  for (let i = 1; i <= 9; i++) {
    perRhk[i].files.sort((a, b) => a.name.localeCompare(b.name, 'id'));
  }
  unknown.sort((a, b) => a.name.localeCompare(b.name, 'id'));

  const counted = Object.values(perRhk).reduce((s, r) => s + r.count, 0);
  return {
    rootTitle,
    rootId,
    totalCounted: counted,
    totalFiles,
    foldersVisited,
    truncated,
    perRhk,
    unknown,
    excludedOtherYear,
    inaccessible,
    checkedAt: new Date().toISOString(),
  };
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  const input = (req.query && (req.query.url || req.query.id)) || '';
  const folderId = extractFolderId(input);
  if (!folderId) {
    res.status(400).json({
      ok: false,
      error:
        'Tautan folder tidak dikenali. Tempel tautan folder Google Drive, contohnya https://drive.google.com/drive/folders/xxxx',
    });
    return;
  }
  try {
    const result = await crawl(folderId);
    res.status(200).json({ ok: true, ...result });
  } catch (e) {
    const status = e.status || 0;
    let message;
    if (status === 401 || status === 403) {
      message =
        'Folder belum bisa dibaca. Pastikan pengaturan berbagi folder diubah menjadi "Siapa saja yang memiliki link" (Anyone with the link), lalu coba lagi.';
    } else if (status === 404) {
      message = 'Folder tidak ditemukan. Periksa kembali tautannya, mungkin salah salin atau folder sudah dihapus.';
    } else {
      message = 'Gagal membaca folder dari Google Drive. Coba lagi beberapa saat lagi.';
    }
    res.status(422).json({ ok: false, error: message, driveStatus: status });
  }
};

// Diekspor untuk pengujian lokal.
module.exports._test = { extractFolderId, detectRhk, parseFolderHtml, crawl };
