module.exports = {
  forbidden: [
    { name: 'ui-does-not-choose-note-algorithms', severity: 'error', from: { path: '^src/ui/' }, to: { path: '^src/(application/implementations/|domain/note-stabilization)' } },
    { name: 'implementations-use-models-and-contracts', severity: 'error', from: { path: '^src/application/implementations/' }, to: { pathNot: '^src/(domain/|application/interfaces/)' } },
    { name: 'no-cycles', severity: 'error', from: {}, to: { circular: true } },
    { name: 'domain-stays-independent', severity: 'error', from: { path: '^src/domain/' }, to: { pathNot: '^src/domain/' } },
    { name: 'interfaces-use-models', severity: 'error', from: { path: '^src/application/interfaces/' }, to: { pathNot: '^src/(domain/|application/interfaces/)' } },
    { name: 'services-use-contracts', severity: 'error', from: { path: '^src/application/services/' }, to: { pathNot: '^src/(domain/|application/)' } },
    { name: 'adapters-do-not-own-workflows', severity: 'error', from: { path: '^src/adapters/' }, to: { path: '^src/(app/|application/services/|ui/(?!interfaces/))' } },
    { name: 'ui-does-not-import-adapters', severity: 'error', from: { path: '^src/ui/' }, to: { path: '^src/(adapters/|app/)' } },
    { name: 'ui-contracts-stay-small', severity: 'error', from: { path: '^src/ui/interfaces/' }, to: { pathNot: '^src/(domain/|ui/interfaces/)' } },
    { name: 'ui-does-not-import-engines', severity: 'error', from: { path: '^src/ui/' }, to: { path: 'node_modules/(@tensorflow|@spotify|konva|idb)/' } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsConfig: { fileName: 'tsconfig.json' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: { extensions: ['.ts', '.tsx', '.js', '.json', '.css'] },
  },
};
