import { redactPii } from "./security.js";

/**
 * Keep the latest 5 redacted turns for the public GET /api/turns mirror.
 * Raw phone numbers and emails are always stripped before storage.
 */
export class TurnMirror {
  constructor(maxTurns = 5) {
    this.maxTurns = maxTurns;
    this.turns = [];
  }

  record({ role, text, channel = "web", simulated = true }) {
    this.turns.push({
      role,
      text: redactPii(text),
      channel,
      simulated,
      timestamp: new Date().toISOString(),
    });
    if (this.turns.length > this.maxTurns) {
      this.turns = this.turns.slice(-this.maxTurns);
    }
  }

  list() {
    return [...this.turns];
  }
}
