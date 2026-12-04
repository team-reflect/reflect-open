#!/bin/sh
mise install --quiet gradle && exec mise run --quiet --skip-tools gradle -- "$@"
