'use strict';

// The project these tools work on: where `npm run` was started, which is the
// folder with the project's package.json. Everything they read and write
// (apps/ or config.xml, certs/, build/, dist/, .tvrc.json) is relative to it,
// so the same tools serve every repo that installs this package.

const path = require('path');

module.exports = path.resolve(process.env.TBOX_ROOT || process.cwd());
