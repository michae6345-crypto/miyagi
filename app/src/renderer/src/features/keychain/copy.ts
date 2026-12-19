/**
 * Feature: keychain (Linear MIC-186). The words of the refused-Keychain notice. Brand: lowercase "miyagi", 12 words
 * or fewer a sentence, calm, no blame.
 */
import { copy } from '../../core/theme'

export const KEYCHAIN_COPY = {
  text: `${copy.name} couldn't save your sign-in. Allow Keychain access to stay signed in.`,
  retry: 'Try again',
  /** Try again was pressed and the Keychain still said no. */
  still: 'Still not saved. Choose Allow when the Keychain asks.'
} as const
