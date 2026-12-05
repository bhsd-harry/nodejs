import * as fs from 'fs';
import * as path from 'path';
import {Session} from 'node:inspector/promises';
import {styleText} from 'util';
import {execSync} from 'child_process';
import type {Profiler} from 'node:inspector';

export * from './replace.js';

declare interface ProfileNode extends Pick<Profiler.ProfileNode, 'callFrame' | 'hitCount'> {
	positionTicks: Record<number, number>;
}

/**
 * Adds the ticks to the myTicks object.
 * @param myTicks ticks记录对象
 * @param positionTicks positionTicks数组
 */
const addTicks = (myTicks: Record<number, number>, positionTicks?: Profiler.PositionTickInfo[]): void => {
	if (positionTicks) {
		for (const {line, ticks} of positionTicks) {
			myTicks[line] = (myTicks[line] ?? 0) + ticks;
		}
	}
};

/**
 * 进行性能分析，生成prof.json和prof-summary.json文件
 * @param callback 要分析的函数
 * @param dir 输出文件夹路径
 * @param n 重复次数，默认1
 */
export const profile = async (callback: () => void | Promise<void>, dir: string, n = 1): Promise<void> => {
	const session = new Session();
	session.connect();
	if (typeof gc === 'function') {
		// Heap profiling
		await session.post('HeapProfiler.enable');
		gc();
		await session.post('HeapProfiler.startSampling', {samplingInterval: 16_384});
		await session.post('HeapProfiler.startSampling');
		try {
			await callback();
		} catch (e) {
			await session.post('HeapProfiler.stopSampling');
			session.disconnect();
			throw e;
		}
		gc();
		const {profile: heapProfile} = await session.post('HeapProfiler.stopSampling');
		fs.writeFileSync(path.join(dir, 'prof.heapprofile'), JSON.stringify(heapProfile));
	} else {
		// CPU profiling
		await session.post('Profiler.enable');
		await session.post('Profiler.setSamplingInterval', {interval: 100});
		await session.post('Profiler.start');
		const start = performance.now();
		try {
			await callback();
		} catch (e) {
			await session.post('Profiler.stop');
			session.disconnect();
			throw e;
		}
		const elapsed = performance.now() - start;
		const {profile: cpuProfile} = await session.post('Profiler.stop'),
			{nodes} = cpuProfile,
			useful = nodes.filter(
				({callFrame: {url}, hitCount, children}) => url.startsWith('file:///')
					&& (hitCount || children),
			),
			summary: ProfileNode[] = [];
		for (const {callFrame, hitCount, positionTicks} of useful) {
			const existing = summary.find(
					({callFrame: {scriptId, lineNumber, columnNumber}}) => callFrame.scriptId === scriptId
						&& callFrame.lineNumber === lineNumber && callFrame.columnNumber === columnNumber,
				),
				myTicks: Record<number, number> = {};
			addTicks(myTicks, positionTicks);
			if (existing) {
				if (hitCount) {
					existing.hitCount = (existing.hitCount ?? 0) + hitCount;
				}
				addTicks(existing.positionTicks, positionTicks);
			} else {
				summary.push({callFrame, hitCount, positionTicks: myTicks});
			}
		}
		fs.writeFileSync(path.join(dir, 'prof.cpuprofile'), JSON.stringify(cpuProfile));
		fs.writeFileSync(path.join(dir, 'prof.json'), `${JSON.stringify(useful, null, '\t')}\n`);
		fs.writeFileSync(
			path.join(dir, 'prof-summary.json'),
			`${JSON.stringify(summary, null, '\t')}\n`,
		);
		console.log(`Time per iteration: ${(elapsed / n).toFixed(2)}ms`);
	}
	session.disconnect();
};

/**
 * 刷新屏幕输出
 * @param str 要输出的字符串
 */
export const refreshStdout = (str: string): void => {
	if (process.stdout.isTTY) {
		process.stdout.moveCursor(-process.stdout.columns, 0);
		process.stdout.clearLine(0);
		process.stdout.write(`\x1B[?7l${str}\x1B[?7h\r`);
	}
};

/**
 * 将字符串以绿色显示
 * @param str 要显示的字符串
 */
export const green = (str: string): string => styleText('green', str);

/**
 * 将字符串以黄色显示
 * @param str 要显示的字符串
 */
export const yellow = (str: string): string => styleText('yellow', str);

/**
 * 将字符串以红色显示
 * @param str 要显示的字符串
 */
export const red = (str: string): string => styleText('red', str);

/**
 * 将字符串以蓝色显示
 * @param str 要显示的字符串
 */
export const blue = (str: string): string => styleText('blue', str);

/**
 * 将字符串以灰色显示
 * @param str 要显示的字符串
 */
export const gray = (str: string): string => styleText('gray', str);

/**
 * 获取git邮箱
 * @throws `Error` 未配置git邮箱
 */
export const getEmail = (): string => {
	try {
		return execSync('git config user.email', {encoding: 'utf8'}).trim();
	} catch (e) {
		throw new Error('Please configure your git email first!', {cause: e});
	}
};

/**
 * 睡眠指定毫秒数，可通过返回的对象的skip方法提前结束睡眠
 * @param ms 要睡眠的毫秒数
 */
export const sleepWithResolver = (ms: number): {promise: Promise<void>, skip(): void} => {
	// oxlint-disable-next-line @typescript-eslint/no-invalid-void-type
	const {promise, resolve} = Promise.withResolvers<void>(),
		timer = setTimeout(resolve, ms);
	return {
		promise,
		skip(): void {
			clearTimeout(timer);
			resolve();
		},
	};
};
