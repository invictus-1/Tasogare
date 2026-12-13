import Anthropic from '@anthropic-ai/sdk'
import { because, isMistake, isWeb, NONE, note, noteCrash, NotSent, Problem } from '../problems'

/**
 * Notes a request to a model that failed, with the web answer's number or the system's, if it has
 * one. Never the error's text: services quote the prompt in it. Nor whose service it was, or which model.
 */
export function noteModel(at: number, err: unknown): void {
  const detail = because(err)
  if (err instanceof Anthropic.APIUserAbortError || err instanceof NotSent) return
  if (isWeb(detail)) note(at, Problem.ModelAnswer, detail)
  else if (detail !== NONE || err instanceof Anthropic.APIConnectionError || (err instanceof Error && !!err.cause)) note(at, Problem.ModelReach, detail)
  else if (err instanceof Anthropic.APIError) note(at, Problem.ModelAnswer)
  else if (isMistake(err)) noteCrash(err)
  else note(at, Problem.ModelOther)
}
