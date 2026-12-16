/**
 * Turn notifications for DeepSeek Harness (Host half).
 *
 * Declares the live preferences synced to the Client and backs them as a settings document
 * section, so the Client settings row can persist edits. Notification delivery itself runs in
 * the Client module: the system notification API and window focus are browser-side facts.
 */
import z from '@deepseek-ai/schemastery';

export const Config = z.object({
  enabled: z.boolean().default(true).volatile(),
  turnComplete: z.boolean().default(true).volatile(),
  approval: z.boolean().default(true).volatile(),
  question: z.boolean().default(true).volatile(),
  condition: z.union(['always', 'unfocused']).default('always').volatile(),
});

/**
 * Register the preferences as a settings document section so the Client settings row can persist edits.
 * @param ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber), 'turn-notify: settings form');
  });
}
