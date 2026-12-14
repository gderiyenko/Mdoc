.PHONY: build install start dev clean it

BUN := $(shell command -v bun 2>/dev/null || echo /opt/homebrew/bin/bun)


build: ## Build standalone, ad-hoc signed Mdoc.app bundle in the project root
	./build.sh


install: build ## Build Mdoc.app and install it to /Applications/Mdoc.app (recommended for Launch at Login)
	rm -rf /Applications/Mdoc.app
	ditto Mdoc.app /Applications/Mdoc.app
	@echo "Installed to /Applications/Mdoc.app"

start: ## Run Mdoc directly via Electron without packaging Mdoc.app
	$(BUN) run start

dev: ## Run Mdoc in development mode with automatic UI reload on renderer file changes
	$(BUN) run dev

clean: ## Remove the built Mdoc.app bundle from the project root
	rm -rf Mdoc.app

it: ## Open ~/.config/mdoc/config.toml in DEFAULT_EDITOR (or macOS default app)
	$${DEFAULT_EDITOR:-open} "$$HOME/.config/mdoc/config.toml"
