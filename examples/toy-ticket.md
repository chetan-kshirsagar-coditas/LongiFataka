# Ticket: text utilities

Add these exported functions to src/index.js:

1. `slugify(text)`: lowercase, trim, replace runs of non-alphanumeric characters with a single `-`, no leading or trailing `-`. `slugify("  Hello, World!  ")` returns `"hello-world"`. Non-string input throws a TypeError.
2. `wordCount(text)`: number of whitespace-separated words; empty or whitespace-only string returns 0.
3. `truncate(text, max)`: if text is longer than max, return the first max-1 characters followed by `…`; otherwise return text unchanged. `max` below 1 throws a RangeError.
