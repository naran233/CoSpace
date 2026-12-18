/* CoSpace P0 定时备份（零依赖）：SQLite VACUUM INTO 生成一致性快照
   用法：
     node scripts/backup.js --once         立即备份一次
     node scripts/backup.js                常驻，每天 02:00 备份（保留最近 14 份）
   环境变量：COSPACE_DATA_DIR、COSPACE_BACKUP_KEEP（默认 14）、COSPACE_BACKUP_HOUR（默认 2） */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const DATA = process.env.COSPACE_DATA_DIR || path.resolve(__dirname, '..', 'data');
const DB = path.join(DATA, 'cospace.db');
const BACKUP_DIR = process.env.COSPACE_BACKUP_DIR || path.join(DATA, 'backups');
const KEEP = Math.max(1, Number(process.env.COSPACE_BACKUP_KEEP || 14));
const HOUR = Math.max(0, Math.min(23, Number(process.env.COSPACE_BACKUP_HOUR || 2)));

function ts(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
function log(msg) { console.log(`[backup ${new Date().toLocaleString()}] ${msg}`); }

function backup() {
  if (!fs.existsSync(DB)) { log('数据库不存在，跳过：' + DB); return null; }
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const out = path.join(BACKUP_DIR, `cospace-${ts()}.db`);
  const db = new DatabaseSync(DB, { readonly: true });
  try {
    const sqlPath = out.replace(/\\/g, '/').replace(/'/g, "''");
    db.exec(`VACUUM INTO '${sqlPath}'`);
    log(`备份完成 ${path.basename(out)} (${(fs.statSync(out).size/1024).toFixed(0)} KB)`);
  } finally { db.close(); }
  // 清理旧备份
  const files = fs.readdirSync(BACKUP_DIR).filter(f => /^cospace-\d{8}-\d{6}\.db$/.test(f)).sort().reverse();
  for (const f of files.slice(KEEP)) { try { fs.unlinkSync(path.join(BACKUP_DIR, f)); log('清理旧备份 ' + f); } catch (_) {} }
  return out;
}

if (process.argv.includes('--once')) {
  backup();
} else {
  backup();
  let lastDay = new Date().getDate();
  setInterval(() => {
    const now = new Date();
    if (now.getHours() === HOUR && now.getMinutes() < 5 && now.getDate() !== lastDay) { lastDay = now.getDate(); backup(); }
  }, 60000).unref();
  log(`常驻模式：每天 ${HOUR}:00 备份，保留 ${KEEP} 份 → ${BACKUP_DIR}`);
}
