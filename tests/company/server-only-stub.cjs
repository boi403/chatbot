"use strict";
// Permite importar módulos marcados com "server-only" fora do Next.js (testes).
const Module = require("node:module");
const path = require.resolve("server-only");
require.cache[path] = new Module.Module(path);
require.cache[path].loaded = true;
require.cache[path].exports = {};
