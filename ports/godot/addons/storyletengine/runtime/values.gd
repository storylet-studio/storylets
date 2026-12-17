@tool   # editor-reachable: the bundle inspector plugin resolves bundles in the
        # editor, where a non-tool script loads as a placeholder
# Scalar value helpers: a thin shim over the SHARED implementation.
#
# The helpers live once in expr/ports/godot/values.gd, vendored beside this as
# expr/values.gd. This file only gives them a Storylet Engine identity, because
# Godot registers class_name project-wide and the shared source must not claim
# one.
class_name StoryletValues
extends "expr/values.gd"


## The Storylets condition coercion, under its old name. The rule itself is
## truthy() on the shared source, which Patter uses too: the two share a
## property registry, so they must agree.
static func condition_passes(v) -> bool:
	return truthy(v)
