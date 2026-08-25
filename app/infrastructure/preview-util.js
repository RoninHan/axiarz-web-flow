function isFatalPreviewLog(value) {
  const text = String(value || '');
  return /EADDRINUSE|uncaught exception|fatal error/i.test(text) && !text.includes('ExperimentalWarning');
}

module.exports = { isFatalPreviewLog };
