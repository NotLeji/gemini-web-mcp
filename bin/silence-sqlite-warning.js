const origEmit = process.emit;
process.emit = function (name, data, ...args) {
  if (name === "warning" && data && typeof data === "object" && data.name === "ExperimentalWarning" && String(data.message).includes("SQLite")) {
    return false;
  }
  return origEmit.call(this, name, data, ...args);
};
