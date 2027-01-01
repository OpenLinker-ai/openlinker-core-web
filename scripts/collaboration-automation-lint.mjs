import { relative } from "node:path";
import base from "../eslint.config.mjs";

const folder="collaboration/extensions/automation/";
const paths=[
  /^src\/components\/collaboration\/extensions\/automation\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.tsx$/,
  /^src\/lib\/collaboration\/extensions\/automation\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.ts$/,
  /^src\/messages\/collaboration-automation\.ts$/,
  /^scripts\/collaboration-automation(?:-[a-z0-9]+)*(?:\.test)?\.mjs$/,
];
const privateSinks=new Set(["localStorage","sessionStorage","indexedDB","console"]);

const boundary={
  meta:{type:"problem",schema:[]},
  create(context) {
    const file=relative(context.cwd,context.filename).replaceAll("\\","/");
    const report=(node,message)=>context.report({node,message});
    const common={
      Program(node) {
        if(!paths.some(pattern=>pattern.test(file))) report(node,"Use a lower-case hyphenated name in the assigned extension directory.");
        for(const comment of context.sourceCode.getAllComments()) report(comment,"Keep code free of comments.");
      },
    };
    if(file.startsWith("scripts/")) return common;
    function checkAccess(node,key) {
      if(privateSinks.has(key)) report(node,"Keep private collaboration data in memory and out of logs.");
      if(key==="fetch" && file!=="src/lib/"+folder+"core.ts") report(node,"Use WorkClient or the authenticated private Core transport.");
    }
    return {
      ...common,
      Identifier(node) {
        checkAccess(node,node.name);
      },
      MemberExpression(node) {
        if(node.computed && node.property.type==="Literal") checkAccess(node,node.property.value);
      },
      JSXOpeningElement(node) {
        if(node.name.name==="form") report(node,"The containing workbench owns the form.");
        if(node.name.name==="button" && !node.attributes.some(attr=>attr.name?.name==="type" && attr.value?.value==="button")) {
          report(node,"Use an explicit non-submit button in the extension.");
        }
      },
      JSXAttribute(node) {
        if(node.name.name==="dangerouslySetInnerHTML") report(node,"Render collaboration material as text.");
      },
    };
  },
};

const automationConfig=[
  ...base,
  {
    files:[
      "src/{lib,components}/"+folder+"**/*.{ts,tsx,mjs,js,jsx}",
      "src/messages/collaboration-automation.ts",
      "scripts/collaboration-automation*.mjs",
    ],
    plugins:{automation:{rules:{"extension-boundary":boundary}}},
    rules:{"automation/extension-boundary":"error"},
  },
];

export default automationConfig;
