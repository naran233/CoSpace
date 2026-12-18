/* CoSpace P0 进程守护（零依赖）：后端异常退出自动拉起，指数退避，日志落盘
   用法：node scripts/guardian.js
   停止：Ctrl+C（会先优雅关闭子进程） */
'use strict';
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const LOG = process.env.COSPACE_GUARD_LOG || path.join(ROOT, 'data', 'guardian.log');
let child = null, restarts = 0, stopping = false;

function log(msg) {
  const line = `[${new Date().toLocaleString()}] ${msg}\n`;
  try { fs.mkdirSync(path.dirname(LOG), { recursive: true }); fs.appendFileSync(LOG, line); } catch (_) {}
  process.stdout.write(line);
}
function start() {
  const env = { ...process.env };
  child = spawn(process.execPath, [path.join(ROOT, 'server.js')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => process.stdout.write(`[server] ${d}`));
  child.stderr.on('data', d => process.stderr.write(`[server:err] ${d}`));
  child.on('exit', (code, signal) => {
    if (stopping) return;
    restarts++;
    const delay = Math.min(30000, 1000 * Math.pow(2, Math.min(restarts, 5)));
    log(`后端退出（code=${code} signal=${signal}），${delay}ms 后第 ${restarts} 次重启`);
    setTimeout(start, delay);
  });
  log('后端已启动 pid=' + child.pid);
}
function stop() {
  stopping = true;
  if (child && child.pid) { try { process.kill(child.pid, 'SIGTERM'); } catch (_) {} }
  log('守护进程已停止');
  process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
start();
