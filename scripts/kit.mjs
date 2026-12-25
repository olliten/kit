#!/usr/bin/env node
import { sourceLoader } from "../src/substrate/adapters/source-loader.mjs";

if (sourceLoader.isMain(import.meta.url))
  await sourceLoader.dispatch(import.meta.url);
