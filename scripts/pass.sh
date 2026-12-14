#!/bin/bash
# Generates a random password to clipboard.

PASSWORD_LENGTH="${MDOC_PASSWORD_LENGTH:-16}"
PASSWORD=$(openssl rand -base64 $PASSWORD_LENGTH | tr -dc 'a-zA-Z0-9' | cut -c1-$PASSWORD_LENGTH)
echo $PASSWORD | pbcopy