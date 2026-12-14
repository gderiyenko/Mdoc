#!/bin/bash
# Sends a native macOS greeting notification (demonstrates mdoc_ask prompt)

name="${1:-$(mdoc_ask "Who should Mdoc greet?" "World")}"
osascript -e "display notification \"Hello, ${name}!\" with title \"Mdoc\""
