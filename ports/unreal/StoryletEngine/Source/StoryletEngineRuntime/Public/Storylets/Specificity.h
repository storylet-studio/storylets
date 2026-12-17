// Matched-constraint specificity: a port of @wildwinter/expr's specificity scorer.
//
// The scorer is the SHARED source, vendored from expr/ports/unreal/Specificity.h
// to Expr/Specificity.h beside this. It is the kernel's, named in `storylets` by
// Kernel.h, so
// MatchedSpecificity, CountingCall and EvalTruthy read here exactly as they did
// when this file held them.
#pragma once

#include "Storylets/Kernel.h"   // the shared kernel (Expr/), its names in `storylets`, and kernelCall
