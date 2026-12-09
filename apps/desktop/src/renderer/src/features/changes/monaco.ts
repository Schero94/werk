// The editor core without the bundled languages, whose workers (TypeScript, JSON, ...) aren't needed to read code.
// Basic language grammars are loaded on demand per file type; the one editor worker computes the diffs.
import 'monaco-editor/esm/vs/editor/edcore.main';
import type {Environment} from 'monaco-editor';
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

import {trackEditor} from '@/features/find/editor-find';

import './monaco.css';

(self as typeof self & {MonacoEnvironment: Environment}).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// The app's find bar searches the focused editor (Cmd+F), in place of Monaco's own find widget.
monaco.editor.onDidCreateEditor(trackEditor);

export {monaco};

interface BasicLanguageModule {
  conf?: monaco.languages.LanguageConfiguration;
  language?: monaco.languages.IMonarchLanguage;
}

const LANGUAGE_LOADERS: Record<string, () => Promise<BasicLanguageModule>> = {
  azcli: () => import('monaco-editor/esm/vs/basic-languages/azcli/azcli'),
  bat: () => import('monaco-editor/esm/vs/basic-languages/bat/bat'),
  bicep: () => import('monaco-editor/esm/vs/basic-languages/bicep/bicep'),
  c: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp'),
  clojure: () => import('monaco-editor/esm/vs/basic-languages/clojure/clojure'),
  coffee: () => import('monaco-editor/esm/vs/basic-languages/coffee/coffee'),
  cpp: () => import('monaco-editor/esm/vs/basic-languages/cpp/cpp'),
  csharp: () => import('monaco-editor/esm/vs/basic-languages/csharp/csharp'),
  css: () => import('monaco-editor/esm/vs/basic-languages/css/css'),
  cypher: () => import('monaco-editor/esm/vs/basic-languages/cypher/cypher'),
  dart: () => import('monaco-editor/esm/vs/basic-languages/dart/dart'),
  dockerfile: () =>
    import('monaco-editor/esm/vs/basic-languages/dockerfile/dockerfile'),
  elixir: () => import('monaco-editor/esm/vs/basic-languages/elixir/elixir'),
  fsharp: () => import('monaco-editor/esm/vs/basic-languages/fsharp/fsharp'),
  go: () => import('monaco-editor/esm/vs/basic-languages/go/go'),
  graphql: () => import('monaco-editor/esm/vs/basic-languages/graphql/graphql'),
  handlebars: () =>
    import('monaco-editor/esm/vs/basic-languages/handlebars/handlebars'),
  hcl: () => import('monaco-editor/esm/vs/basic-languages/hcl/hcl'),
  html: () => import('monaco-editor/esm/vs/basic-languages/html/html'),
  ini: () => import('monaco-editor/esm/vs/basic-languages/ini/ini'),
  java: () => import('monaco-editor/esm/vs/basic-languages/java/java'),
  javascript: () =>
    import('monaco-editor/esm/vs/basic-languages/javascript/javascript'),
  julia: () => import('monaco-editor/esm/vs/basic-languages/julia/julia'),
  kotlin: () => import('monaco-editor/esm/vs/basic-languages/kotlin/kotlin'),
  less: () => import('monaco-editor/esm/vs/basic-languages/less/less'),
  liquid: () => import('monaco-editor/esm/vs/basic-languages/liquid/liquid'),
  lua: () => import('monaco-editor/esm/vs/basic-languages/lua/lua'),
  markdown: () =>
    import('monaco-editor/esm/vs/basic-languages/markdown/markdown'),
  mdx: () => import('monaco-editor/esm/vs/basic-languages/mdx/mdx'),
  mysql: () => import('monaco-editor/esm/vs/basic-languages/mysql/mysql'),
  'objective-c': () =>
    import('monaco-editor/esm/vs/basic-languages/objective-c/objective-c'),
  pascal: () => import('monaco-editor/esm/vs/basic-languages/pascal/pascal'),
  perl: () => import('monaco-editor/esm/vs/basic-languages/perl/perl'),
  pgsql: () => import('monaco-editor/esm/vs/basic-languages/pgsql/pgsql'),
  php: () => import('monaco-editor/esm/vs/basic-languages/php/php'),
  powershell: () =>
    import('monaco-editor/esm/vs/basic-languages/powershell/powershell'),
  proto: () => import('monaco-editor/esm/vs/basic-languages/protobuf/protobuf'),
  pug: () => import('monaco-editor/esm/vs/basic-languages/pug/pug'),
  python: () => import('monaco-editor/esm/vs/basic-languages/python/python'),
  r: () => import('monaco-editor/esm/vs/basic-languages/r/r'),
  redis: () => import('monaco-editor/esm/vs/basic-languages/redis/redis'),
  restructuredtext: () =>
    import('monaco-editor/esm/vs/basic-languages/restructuredtext/restructuredtext'),
  ruby: () => import('monaco-editor/esm/vs/basic-languages/ruby/ruby'),
  rust: () => import('monaco-editor/esm/vs/basic-languages/rust/rust'),
  scala: () => import('monaco-editor/esm/vs/basic-languages/scala/scala'),
  scheme: () => import('monaco-editor/esm/vs/basic-languages/scheme/scheme'),
  scss: () => import('monaco-editor/esm/vs/basic-languages/scss/scss'),
  shell: () => import('monaco-editor/esm/vs/basic-languages/shell/shell'),
  solidity: () =>
    import('monaco-editor/esm/vs/basic-languages/solidity/solidity'),
  sparql: () => import('monaco-editor/esm/vs/basic-languages/sparql/sparql'),
  sql: () => import('monaco-editor/esm/vs/basic-languages/sql/sql'),
  swift: () => import('monaco-editor/esm/vs/basic-languages/swift/swift'),
  systemverilog: () =>
    import('monaco-editor/esm/vs/basic-languages/systemverilog/systemverilog'),
  tcl: () => import('monaco-editor/esm/vs/basic-languages/tcl/tcl'),
  twig: () => import('monaco-editor/esm/vs/basic-languages/twig/twig'),
  typescript: () =>
    import('monaco-editor/esm/vs/basic-languages/typescript/typescript'),
  typespec: () =>
    import('monaco-editor/esm/vs/basic-languages/typespec/typespec'),
  vb: () => import('monaco-editor/esm/vs/basic-languages/vb/vb'),
  verilog: () =>
    import('monaco-editor/esm/vs/basic-languages/systemverilog/systemverilog'),
  wgsl: () => import('monaco-editor/esm/vs/basic-languages/wgsl/wgsl'),
  xml: () => import('monaco-editor/esm/vs/basic-languages/xml/xml'),
  yaml: () => import('monaco-editor/esm/vs/basic-languages/yaml/yaml'),
};

const FILENAME_TO_LANGUAGE: Record<string, string> = {
  dockerfile: 'dockerfile',
  config: 'ini',
  '.gitattributes': 'ini',
  '.gitconfig': 'ini',
  '.editorconfig': 'ini',
  jakefile: 'javascript',
  rakefile: 'ruby',
  gemfile: 'ruby',
};

const EXT_TO_LANGUAGE: Record<string, string> = {
  '.azcli': 'azcli',
  '.bat': 'bat',
  '.cmd': 'bat',
  '.bicep': 'bicep',
  '.c': 'c',
  '.h': 'c',
  '.clj': 'clojure',
  '.cljs': 'clojure',
  '.cljc': 'clojure',
  '.edn': 'clojure',
  '.coffee': 'coffee',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.hpp': 'cpp',
  '.hh': 'cpp',
  '.hxx': 'cpp',
  '.cs': 'csharp',
  '.csx': 'csharp',
  '.cake': 'csharp',
  '.css': 'css',
  '.cypher': 'cypher',
  '.cyp': 'cypher',
  '.dart': 'dart',
  '.dockerfile': 'dockerfile',
  '.ex': 'elixir',
  '.exs': 'elixir',
  '.fs': 'fsharp',
  '.fsi': 'fsharp',
  '.ml': 'fsharp',
  '.mli': 'fsharp',
  '.fsx': 'fsharp',
  '.fsscript': 'fsharp',
  '.go': 'go',
  '.graphql': 'graphql',
  '.gql': 'graphql',
  '.handlebars': 'handlebars',
  '.hbs': 'handlebars',
  '.tf': 'hcl',
  '.tfvars': 'hcl',
  '.hcl': 'hcl',
  '.html': 'html',
  '.htm': 'html',
  '.shtml': 'html',
  '.xhtml': 'html',
  '.mdoc': 'html',
  '.jsp': 'html',
  '.asp': 'html',
  '.aspx': 'html',
  '.jshtm': 'html',
  '.ini': 'ini',
  '.properties': 'ini',
  '.gitconfig': 'ini',
  '.toml': 'ini',
  '.env': 'ini',
  '.java': 'java',
  '.jav': 'java',
  '.js': 'javascript',
  '.es6': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.jl': 'julia',
  '.kt': 'kotlin',
  '.kts': 'kotlin',
  '.less': 'less',
  '.liquid': 'liquid',
  '.lua': 'lua',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mdown': 'markdown',
  '.mkdn': 'markdown',
  '.mkd': 'markdown',
  '.mdwn': 'markdown',
  '.mdtxt': 'markdown',
  '.mdtext': 'markdown',
  '.mdx': 'mdx',
  '.m': 'objective-c',
  '.pas': 'pascal',
  '.p': 'pascal',
  '.pp': 'ruby',
  '.pl': 'perl',
  '.pm': 'perl',
  '.php': 'php',
  '.php4': 'php',
  '.php5': 'php',
  '.phtml': 'php',
  '.ctp': 'php',
  '.ps1': 'powershell',
  '.psm1': 'powershell',
  '.psd1': 'powershell',
  '.proto': 'proto',
  '.jade': 'pug',
  '.pug': 'pug',
  '.py': 'python',
  '.rpy': 'python',
  '.pyw': 'python',
  '.cpy': 'python',
  '.gyp': 'python',
  '.gypi': 'python',
  '.r': 'r',
  '.rhistory': 'r',
  '.rmd': 'r',
  '.rprofile': 'r',
  '.rt': 'r',
  '.redis': 'redis',
  '.rst': 'restructuredtext',
  '.rb': 'ruby',
  '.rbx': 'ruby',
  '.rjs': 'ruby',
  '.gemspec': 'ruby',
  '.rs': 'rust',
  '.rlib': 'rust',
  '.scala': 'scala',
  '.sc': 'scala',
  '.sbt': 'scala',
  '.scm': 'scheme',
  '.ss': 'scheme',
  '.sch': 'scheme',
  '.rkt': 'scheme',
  '.scss': 'scss',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.sol': 'solidity',
  '.rq': 'sparql',
  '.sql': 'sql',
  '.swift': 'swift',
  '.sv': 'systemverilog',
  '.svh': 'systemverilog',
  '.tcl': 'tcl',
  '.twig': 'twig',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.cts': 'typescript',
  '.mts': 'typescript',
  '.tsp': 'typespec',
  '.vb': 'vb',
  '.v': 'verilog',
  '.vh': 'verilog',
  '.wgsl': 'wgsl',
  '.xml': 'xml',
  '.xsd': 'xml',
  '.dtd': 'xml',
  '.ascx': 'xml',
  '.csproj': 'xml',
  '.config': 'xml',
  '.props': 'xml',
  '.targets': 'xml',
  '.wxi': 'xml',
  '.wxl': 'xml',
  '.wxs': 'xml',
  '.xaml': 'xml',
  '.svg': 'xml',
  '.svgz': 'xml',
  '.opf': 'xml',
  '.xslt': 'xml',
  '.xsl': 'xml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
};

const registeredStubs = new Set<string>();
const loadedLanguages = new Map<string, Promise<void>>();

function ensureLanguageRegistered(langId: string): void {
  if (registeredStubs.has(langId)) return;
  registeredStubs.add(langId);

  if (!monaco.languages.getLanguages().some(l => l.id === langId)) {
    monaco.languages.register({id: langId});
  }
}

/**
 * Lazily loads a single Monaco basic-language grammar contribution on demand.
 * Registers the language ID synchronously first so models created immediately keep their
 * language ID and automatically re-tokenize once the contribution finishes loading.
 */
export function ensureMonacoLanguage(langId: string): Promise<void> {
  const loader = LANGUAGE_LOADERS[langId];
  if (!loader) return Promise.resolve();

  ensureLanguageRegistered(langId);

  const existing = loadedLanguages.get(langId);
  if (existing) return existing;

  const promise = loader()
    .then(mod => {
      if (mod.conf) {
        monaco.languages.setLanguageConfiguration(langId, mod.conf);
      }

      if (mod.language) {
        monaco.languages.setMonarchTokensProvider(langId, mod.language);
      }
    })
    .catch(err => {
      loadedLanguages.delete(langId);
      throw err;
    });

  loadedLanguages.set(langId, promise);

  return promise;
}

export function languageFor(path: string): string {
  const name = path.split(/[\\/]/).pop()?.toLowerCase() ?? '';
  const ext = name.includes('.') ? `.${name.split('.').pop()}` : '';

  const mapped =
    FILENAME_TO_LANGUAGE[name] ?? (ext ? EXT_TO_LANGUAGE[ext] : undefined);

  if (mapped) {
    void ensureMonacoLanguage(mapped);

    return mapped;
  }

  const found = monaco.languages
    .getLanguages()
    .find(
      l =>
        l.filenames?.some(f => f.toLowerCase() === name) ||
        (ext && l.extensions?.includes(ext)),
    );

  return found?.id ?? 'plaintext';
}
