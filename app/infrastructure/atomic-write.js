const fs = require('fs');
const path = require('path');

function removeTree(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}

function writeBatchAtomic(dir, files, resolveIn) {
  const id = `${Date.now()}-${process.pid}-${Math.random().toString(16).slice(2)}`;
  const root = path.join(dir, '.taskflow', 'write-staging', id);
  const stagedRoot = path.join(root, 'new');
  const backupRoot = path.join(root, 'backup');
  const entries = [];

  try {
    // Validate every path/content before touching the project.
    for (const [relative, content] of Object.entries(files || {})) {
      const isEmptyPlaceholder = path.basename(relative) === '.gitkeep';
      if (typeof content !== 'string' || (!content.trim() && !isEmptyPlaceholder)) throw new Error(`文件內容為空: ${relative}`);
      const target = resolveIn(dir, relative);
      const staged = resolveIn(stagedRoot, relative);
      const backup = resolveIn(backupRoot, relative);
      entries.push({ relative, content, target, staged, backup, existed: fs.existsSync(target) });
    }
    if (!entries.length) throw new Error('沒有可寫入文件');

    for (const entry of entries) {
      fs.mkdirSync(path.dirname(entry.staged), { recursive: true });
      fs.writeFileSync(entry.staged, entry.content);
    }

    const committed = [];
    try {
      for (const entry of entries) {
        if (entry.existed) {
          fs.mkdirSync(path.dirname(entry.backup), { recursive: true });
          fs.copyFileSync(entry.target, entry.backup);
        }
        fs.mkdirSync(path.dirname(entry.target), { recursive: true });
        fs.renameSync(entry.staged, entry.target);
        committed.push(entry);
      }
    } catch (error) {
      for (const entry of committed.reverse()) {
        try {
          if (entry.existed) fs.copyFileSync(entry.backup, entry.target);
          else fs.unlinkSync(entry.target);
        } catch {}
      }
      throw error;
    }
    return entries.map((entry) => entry.relative);
  } finally {
    removeTree(root);
  }
}

module.exports = { writeBatchAtomic };
