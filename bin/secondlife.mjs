#!/usr/bin/env node
import { main } from '../src/index.mjs';
try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
