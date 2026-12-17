// Save-file plumbing over the .storyletsave file (storylets/savefile@1: the
// HOST's wrapper: engine envelope plus @world). Mirrors the Unity port's StoryletSave and
// the runtime helpers' save.ts: these helpers are the string boundary, so a foreign or
// malformed blob fails with a clean error rather than corrupting a run. The
// envelope itself lives in the pure core (parity rule: never editor-only);
// this file only strings it. Module-private; UStoryletSave's SerializeState /
// DeserializeState are the public face.
#pragma once

#include "CoreMinimal.h"
#include "Storylets/StoryletValue.h"
#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall
#include <functional>
#include <string>

namespace storylets { class Engine; struct LoadReport; }

/** The engine's current state (envelope + its @world values) as
 *  pretty-printed .storyletsave JSON. */
FString StoryletSaveStateToJson(const storylets::Engine& Engine);

/** Restore an engine from .storyletsave JSON (every flow rebuilt; re-take
 *  handles). False (with OutError) on a foreign or malformed blob: not
 *  valid JSON, a missing/foreign schema tag, or a save for another
 *  project. The engine is untouched on failure. */
bool StoryletLoadStateFromJson(storylets::Engine& Engine, const FString& Json, FString& OutError);

/** The same load, but the file's @world values are RETURNED for the caller to
 *  apply rather than written through the engine: a bound container is restored
 *  directly (the host restoring, which its read-only policy does not bind),
 *  a self-backed engine through setProperty. OutReport, when given, takes
 *  the load's LoadReport (left alone on a refusal). BeforeLoad, when given,
 *  is handed those values before the engine loads, so the caller can put them
 *  in first (the load checks each held card against them); a refused load is
 *  the caller's to put back. */
bool StoryletLoadStateWorld(storylets::Engine& Engine, const FString& Json,
	storylets::OrderedMap<std::string, storylets::StoryletValue>& OutWorld, FString& OutError,
	storylets::LoadReport* OutReport = nullptr,
	const std::function<void(const storylets::OrderedMap<std::string, storylets::StoryletValue>&)>& BeforeLoad = {});
