'use strict';

// The project these tools work on: TBOX_ROOT if set, otherwise found from the
// folder the command was started in (see find-root.js).

const path = require('path');

module.exports = process.env.TBOX_ROOT ? path.resolve(process.env.TBOX_ROOT) : require('./find-root')(process.cwd());
