const modules = ['identity', 'documents', 'import'];

module.exports = {
  forbidden: [
    { name: 'no-cycles', from: { path: '^src/' }, to: { circular: true } },
    { name: 'no-unresolved', from: { path: '^src/' }, to: { couldNotResolve: true } },
    { name: 'client-no-server', from: { path: '^src/client/' }, to: { path: '^src/server/' } },
    { name: 'server-no-client', from: { path: '^src/server/' }, to: { path: '^src/client/' } },
    ...modules.map((name) => {
      const directory = '^src/server/modules/' + name + '/';
      return {
        name: name + '-public-entry-only',
        from: { pathNot: directory },
        to: { path: directory + '(?!index\\.ts$)' },
      };
    }),
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
  },
};
