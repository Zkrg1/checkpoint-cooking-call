"use strict";
// Builds checkpoint-standalone.html: the whole app in ONE file you can double-click.
// No Node needed to RUN it (Node is only used here to build it).
const fs = require("fs"), path = require("path");
const p = (f) => fs.readFileSync(path.join(__dirname, f), "utf8");
const html = p("public/index.html")
  .replace('<link rel="stylesheet" href="style.css">', "<style>\n" + p("public/style.css") + "\n</style>")
  .replace('<script src="app.js"></script>',
    "<script>\nwindow.CheckpointLocal = (function(){ const module = {exports:{}};\n" + p("lib/script.js") + "\nreturn module.exports; })();\n</script>\n<script>\n" + p("public/app.js") + "\n</script>");
fs.writeFileSync(path.join(__dirname, "checkpoint-standalone.html"), html);
console.log("Wrote checkpoint-standalone.html (" + Math.round(html.length / 1024) + " KB)");
