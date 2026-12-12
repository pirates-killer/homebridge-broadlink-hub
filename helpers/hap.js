'use strict';

// HAP-NodeJS as Homebridge gives it to the plugin (set by index.js). Tests run without
// Homebridge and use the dev dependency instead.
let hap;

module.exports = {
  setHap: (h) => {hap = h;},
  getHap: () => hap || (hap = require('@homebridge/hap-nodejs')),
};
