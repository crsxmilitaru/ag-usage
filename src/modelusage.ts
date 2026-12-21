import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import { MODEL_USAGE_REFRESH_INTERVAL_MS } from './constants';
import type { ModelUsageSummary } from './types';

type ScanLogger = (message: string, error?: unknown) => void;

export type ScanMessage =
	| { type: 'log'; message: string; error?: unknown }
	| { type: 'error'; error: unknown }
	| { type: 'unavailable'; error: unknown }
	| { type: 'unchanged'; scannedAt: number }
	| { type: 'result'; summary: ModelUsageSummary };

export class ModelUsageScanner {
	private worker?: Worker;
	private cached?: ModelUsageSummary;
	private pending?: Promise<ModelUsageSummary | null>;
	private rejectScan?: (error: unknown) => void;
	private log?: ScanLogger;
	private sqliteUnavailable = false;
	private disposed = false;

	async fetch(log: ScanLogger, forceRefresh = false): Promise<ModelUsageSummary | null> {
		if (this.disposed) { throw new Error('Usage scanner disposed'); }
		if (this.sqliteUnavailable) { return null; }
		this.log = log;
		if (this.pending) { return this.pending; }
		const now = new Date();
		if (!forceRefresh && this.worker && this.cached &&
			now.getTime() - this.cached.scannedAt < MODEL_USAGE_REFRESH_INTERVAL_MS &&
			new Date(this.cached.scannedAt).toDateString() === now.toDateString()) {
			return this.cached;
		}

		const worker = this.worker ??= this.startWorker();
		this.pending = this.runScan(worker, log);
		return this.pending;
	}

	private async runScan(worker: Worker, log: ScanLogger): Promise<ModelUsageSummary | null> {
		try {
			const summary = await new Promise<ModelUsageSummary | null>((resolve, reject) => {
				this.rejectScan = reject;
				worker.on('message', (message: ScanMessage) => {
					switch (message.type) {
						case 'log':
							log(message.message, message.error);
							break;
						case 'error':
							reject(message.error);
							break;
						case 'unavailable':
							this.sqliteUnavailable = true;
							log('Usage overview is unavailable because node:sqlite is not supported in this runtime', message.error);
							resolve(null);
							break;
						case 'unchanged':
							if (!this.cached) { return reject(new Error('Missing usage summary')); }
							resolve({ ...this.cached, scannedAt: message.scannedAt });
							break;
						case 'result':
							resolve(message.summary);
							break;
					}
				});
				worker.postMessage('scan');
			});
			if (this.sqliteUnavailable) {
				this.stopWorker();
				return null;
			}
			if (summary) {
				this.cached = summary;
			}
			return summary;
		} catch (error) {
			this.stopWorker();
			if (!this.disposed && this.cached) {
				log('Model usage scan failed, retaining previous summary', error);
				return this.cached;
			}
			throw error;
		} finally {
			worker.removeAllListeners('message');
			this.pending = undefined;
			this.rejectScan = undefined;
		}
	}

	private startWorker(): Worker {
		const worker = new Worker(path.join(__dirname, 'modelUsageWorker.js'));
		worker.on('error', error => {
			if (this.worker !== worker) { return; }
			if (this.rejectScan) { this.rejectScan(error); }
			else { this.log?.('Model usage worker failed', error); }
		});
		worker.on('exit', code => {
			if (this.worker !== worker) { return; }
			this.worker = undefined;
			this.rejectScan?.(new Error(`Usage worker exited with code ${code}`));
		});
		return worker;
	}

	private stopWorker(): void {
		const worker = this.worker;
		this.worker = undefined;
		void worker?.terminate();
	}

	dispose(): void {
		this.disposed = true;
		this.rejectScan?.(new Error('Usage scanner disposed'));
		this.stopWorker();
	}
}
