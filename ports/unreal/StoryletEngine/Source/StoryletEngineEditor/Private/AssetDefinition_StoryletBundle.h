// What the Content Browser knows about a Storylet bundle: its name, its colour, and that it's an imported
// asset. The last is what shows the Imported Asset commands (Reimport, Reimport With New File, Open Source
// Location) on its menu, and lets the editor reimport it when its .storyletsc changes on disk. The reimport
// itself is UStoryletBundleFactory's.
#pragma once

#include "AssetDefinitionDefault.h"
#include "AssetDefinition_StoryletBundle.generated.h"

UCLASS()
class UAssetDefinition_StoryletBundle : public UAssetDefinitionDefault
{
	GENERATED_BODY()

public:
	virtual FText GetAssetDisplayName() const override;
	virtual FLinearColor GetAssetColor() const override;
	virtual TSoftClassPtr<UObject> GetAssetClass() const override;
	virtual bool CanImport() const override { return true; }
};
