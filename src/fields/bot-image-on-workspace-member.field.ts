import {
  defineField,
  FieldType,
  STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS,
} from 'twenty-sdk/define';

export const BOT_IMAGE_FIELD_ID = 'f4a2b8c1-3d5e-4f7a-9b1c-2d3e4f5a6b7c';

export default defineField({
  universalIdentifier: BOT_IMAGE_FIELD_ID,
  objectUniversalIdentifier:
    STANDARD_OBJECT_UNIVERSAL_IDENTIFIERS.workspaceMember.universalIdentifier,
  type: FieldType.TEXT,
  name: 'botImage',
  label: 'Bot Image',
  icon: 'IconPhoto',
  description: 'Image URL displayed as the recording bot avatar when it joins meetings',
  defaultValue: "''",
});
