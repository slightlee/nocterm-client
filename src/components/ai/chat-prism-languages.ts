/**
 * prism-light 语言注册表。
 * 与 UI 组件解耦：只在这里维护「支持哪些 fence 语言 / 别名」。
 */
import SyntaxHighlighter from 'react-syntax-highlighter/dist/esm/prism-light';
import bash from 'react-syntax-highlighter/dist/esm/languages/prism/bash';
import batch from 'react-syntax-highlighter/dist/esm/languages/prism/batch';
import c from 'react-syntax-highlighter/dist/esm/languages/prism/c';
import cmake from 'react-syntax-highlighter/dist/esm/languages/prism/cmake';
import cpp from 'react-syntax-highlighter/dist/esm/languages/prism/cpp';
import csharp from 'react-syntax-highlighter/dist/esm/languages/prism/csharp';
import css from 'react-syntax-highlighter/dist/esm/languages/prism/css';
import dart from 'react-syntax-highlighter/dist/esm/languages/prism/dart';
import diff from 'react-syntax-highlighter/dist/esm/languages/prism/diff';
import docker from 'react-syntax-highlighter/dist/esm/languages/prism/docker';
import elixir from 'react-syntax-highlighter/dist/esm/languages/prism/elixir';
import erlang from 'react-syntax-highlighter/dist/esm/languages/prism/erlang';
import git from 'react-syntax-highlighter/dist/esm/languages/prism/git';
import go from 'react-syntax-highlighter/dist/esm/languages/prism/go';
import graphql from 'react-syntax-highlighter/dist/esm/languages/prism/graphql';
import groovy from 'react-syntax-highlighter/dist/esm/languages/prism/groovy';
import haskell from 'react-syntax-highlighter/dist/esm/languages/prism/haskell';
import hcl from 'react-syntax-highlighter/dist/esm/languages/prism/hcl';
import http from 'react-syntax-highlighter/dist/esm/languages/prism/http';
import ini from 'react-syntax-highlighter/dist/esm/languages/prism/ini';
import java from 'react-syntax-highlighter/dist/esm/languages/prism/java';
import javascript from 'react-syntax-highlighter/dist/esm/languages/prism/javascript';
import json from 'react-syntax-highlighter/dist/esm/languages/prism/json';
import jsx from 'react-syntax-highlighter/dist/esm/languages/prism/jsx';
import kotlin from 'react-syntax-highlighter/dist/esm/languages/prism/kotlin';
import less from 'react-syntax-highlighter/dist/esm/languages/prism/less';
import lua from 'react-syntax-highlighter/dist/esm/languages/prism/lua';
import makefile from 'react-syntax-highlighter/dist/esm/languages/prism/makefile';
import markdown from 'react-syntax-highlighter/dist/esm/languages/prism/markdown';
import markup from 'react-syntax-highlighter/dist/esm/languages/prism/markup';
import nginx from 'react-syntax-highlighter/dist/esm/languages/prism/nginx';
import objectivec from 'react-syntax-highlighter/dist/esm/languages/prism/objectivec';
import perl from 'react-syntax-highlighter/dist/esm/languages/prism/perl';
import php from 'react-syntax-highlighter/dist/esm/languages/prism/php';
import powershell from 'react-syntax-highlighter/dist/esm/languages/prism/powershell';
import properties from 'react-syntax-highlighter/dist/esm/languages/prism/properties';
import protobuf from 'react-syntax-highlighter/dist/esm/languages/prism/protobuf';
import python from 'react-syntax-highlighter/dist/esm/languages/prism/python';
import r from 'react-syntax-highlighter/dist/esm/languages/prism/r';
import ruby from 'react-syntax-highlighter/dist/esm/languages/prism/ruby';
import rust from 'react-syntax-highlighter/dist/esm/languages/prism/rust';
import sass from 'react-syntax-highlighter/dist/esm/languages/prism/sass';
import scala from 'react-syntax-highlighter/dist/esm/languages/prism/scala';
import scss from 'react-syntax-highlighter/dist/esm/languages/prism/scss';
import shellSession from 'react-syntax-highlighter/dist/esm/languages/prism/shell-session';
import solidity from 'react-syntax-highlighter/dist/esm/languages/prism/solidity';
import sql from 'react-syntax-highlighter/dist/esm/languages/prism/sql';
import swift from 'react-syntax-highlighter/dist/esm/languages/prism/swift';
import toml from 'react-syntax-highlighter/dist/esm/languages/prism/toml';
import tsx from 'react-syntax-highlighter/dist/esm/languages/prism/tsx';
import typescript from 'react-syntax-highlighter/dist/esm/languages/prism/typescript';
import wasm from 'react-syntax-highlighter/dist/esm/languages/prism/wasm';
import yaml from 'react-syntax-highlighter/dist/esm/languages/prism/yaml';
import zig from 'react-syntax-highlighter/dist/esm/languages/prism/zig';

/** [markdown fence 别名…, Prism grammar] */
const LANGUAGE_PACKS: Array<readonly [readonly string[], unknown]> = [
  [['bash', 'sh', 'shell', 'zsh'], bash],
  [['batch', 'bat', 'cmd'], batch],
  [['c'], c],
  [['cmake'], cmake],
  [['cpp', 'c++', 'cxx'], cpp],
  [['csharp', 'cs', 'c#'], csharp],
  [['css'], css],
  [['dart'], dart],
  [['diff', 'patch'], diff],
  [['docker', 'dockerfile'], docker],
  [['elixir', 'ex', 'exs'], elixir],
  [['erlang', 'erl'], erlang],
  [['git'], git],
  [['go', 'golang'], go],
  [['graphql', 'gql'], graphql],
  [['groovy'], groovy],
  [['haskell', 'hs'], haskell],
  [['hcl', 'terraform', 'tf'], hcl],
  [['http'], http],
  [['ini', 'cfg', 'conf'], ini],
  [['java'], java],
  [['javascript', 'js'], javascript],
  [['json'], json],
  [['jsx'], jsx],
  [['kotlin', 'kt'], kotlin],
  [['less'], less],
  [['lua'], lua],
  [['makefile', 'make'], makefile],
  [['markdown', 'md'], markdown],
  [['html', 'xml', 'svg'], markup],
  [['nginx'], nginx],
  [['objectivec', 'objective-c', 'objc'], objectivec],
  [['perl', 'pl'], perl],
  [['php'], php],
  [['powershell', 'ps1', 'pwsh'], powershell],
  [['properties'], properties],
  [['protobuf', 'proto'], protobuf],
  [['python', 'py'], python],
  [['r'], r],
  [['ruby', 'rb'], ruby],
  [['rust', 'rs'], rust],
  [['sass'], sass],
  [['scala'], scala],
  [['scss'], scss],
  [['shell-session', 'console'], shellSession],
  [['solidity', 'sol'], solidity],
  [['sql'], sql],
  [['swift'], swift],
  [['toml'], toml],
  [['tsx'], tsx],
  [['typescript', 'ts'], typescript],
  [['wasm', 'webassembly'], wasm],
  [['yaml', 'yml'], yaml],
  [['zig'], zig],
];

let registered = false;

/** 幂等注册，供代码块组件在首次渲染前调用。 */
export function ensureChatPrismLanguagesRegistered(): void {
  if (registered) return;

  for (const [aliases, grammar] of LANGUAGE_PACKS) {
    for (const alias of aliases) {
      SyntaxHighlighter.registerLanguage(alias, grammar);
    }
  }

  registered = true;
}
