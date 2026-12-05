import {jsDoc, node, reDoS, extend, getOxlintConfig} from '@bhsd/code-standard';

const config = getOxlintConfig(extend(
	'module',
	jsDoc,
	...node,
	...reDoS,
));

export default config;
