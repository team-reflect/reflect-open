#!/bin/sh
# Runs Gradle through the `gradle` task in mise.toml. Installs only Gradle,
# not the other tools in mise.toml.
mise install --quiet gradle && exec mise run --quiet --skip-tools gradle -- "$@"
