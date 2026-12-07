import { randomBytes } from 'node:crypto'

/**
 * llama.cpp's server answers any web page that asks it, so it's started with a key only this run of
 * Tasogare knows. Without it, a site open in your browser could use (or read from) your models.
 */
export const ENGINE_KEY = randomBytes(32).toString('hex')
