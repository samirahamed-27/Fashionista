import { redactPii } from "./security.js";

/**
 * Keep the latest 5 redacted turns per user/device, plus a separate redacted
 * Linq-only mirror for GET /api/turns when no chatId is provided.
 * Web users never see another person's turns or closet items.
 */
export class TurnMirror {
  constructor(maxTurns = 5, maxUserTurns = 40) {
    this.maxTurns = maxTurns;
    this.maxUserTurns = maxUserTurns;
    this.byUser = new Map();
    this.linqTurns = [];
  }

  record({ userId = "default", role, text, channel = "web", simulated = true }) {
    const entry = {
      role,
      text: redactPii(text),
      channel,
      simulated,
      timestamp: new Date().toISOString(),
    };

    if (!this.byUser.has(userId)) {
      this.byUser.set(userId, []);
    }
    const list = this.byUser.get(userId);
    list.push(entry);
    if (list.length > this.maxUserTurns) {
      this.byUser.set(userId, list.slice(-this.maxUserTurns));
    }

    if (channel === "linq") {
      this.linqTurns.push(entry);
      if (this.linqTurns.length > this.maxTurns) {
        this.linqTurns = this.linqTurns.slice(-this.maxTurns);
      }
    }
  }

  list(userId = null) {
    if (userId) {
      return [...(this.byUser.get(userId) || [])];
    }
    return [...this.linqTurns];
  }

  clear(userId) {
    if (userId) {
      this.byUser.delete(userId);
    }
  }
}
