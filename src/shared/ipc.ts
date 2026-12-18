export const IPC = {
  dialogSelectDirectory: 'dialog:selectDirectory',

  specsList: 'specs:list',
  specsAdd: 'specs:add',
  specsUpdate: 'specs:update',
  specsRemove: 'specs:remove',
  specsScanFiles: 'specs:scanFiles',
  specsReadFile: 'specs:readFile',

  modelsList: 'models:list',
  modelsSave: 'models:save',
  modelsRemove: 'models:remove',
  modelsTest: 'models:test',
  modelsSetSelected: 'models:setSelected',

  promptsList: 'prompts:list',
  promptsSave: 'prompts:save',
  promptsRemove: 'prompts:remove',
  promptsSetSelected: 'prompts:setSelected',

  interpretationsList: 'interpretations:list',
  interpretationsGet: 'interpretations:get',
  interpretationsDelete: 'interpretations:delete',
  interpretationsStart: 'interpretations:start',
  interpretationsCancel: 'interpretations:cancel',

  pdfExport: 'pdf:export',
  pdfGetTask: 'pdf:getTask',
  pdfReady: 'pdf:ready',

  evtInterpretationChunk: 'interpretations:chunk',
  evtInterpretationDone: 'interpretations:done',
  evtInterpretationError: 'interpretations:error'
} as const
