import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Schema from "@deepseek-ai/schemastery";
import { installCua } from "@deepseek-ai/dsh-cua";
import { CuaConfigFields } from "@deepseek-ai/dsh-cua/config";
import { z } from "zod";
import { constants } from "node:fs";
import { access, lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { buildNativeExecutable, sourceNativePackage } from "@deepseek-ai/dsh-cua/native-build";
import { createHash, randomUUID } from "node:crypto";
import { Socket } from "node:net";
import { userInfo } from "node:os";
import { PassThrough, Writable } from "node:stream";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { NativeClient, NativeError } from "@deepseek-ai/dsh-cua/native-client";
import { AsyncLocalStorage } from "node:async_hooks";
import { createUserMessage } from "@deepseek-ai/dsh-llm";
import { COMMON_GUIDANCE, PLATFORM_INPUT_NOTES } from "@deepseek-ai/dsh-cua/guidance";
z.object({ settingsMessage: z.string().min(1) }).extend({
	instruction: z.string().min(1),
	backLabel: z.string().min(1),
	finderLabel: z.string().min(1),
	unavailableMessage: z.string().min(1),
	pollIntervalMs: z.number().int().min(100).max(2 ** 31 - 1)
});
const en = {
	instruction: "Drag {application} to the list in System Settings to allow {permission}",
	backLabel: "Back",
	finderLabel: "Show in Finder",
	unavailableMessage: "Application unavailable. Enable Computer Use again and retry.",
	settingsMessage: "Open System Settings > Privacy & Security > {permission} manually.",
	accessibility: "Accessibility",
	screenRecording: "Screen Recording"
};
const dictionaries = new Map(Object.entries({
	en,
	zh: {
		instruction: "将 {application} 拖入系统设置中的列表以允许{permission}",
		backLabel: "返回",
		finderLabel: "在 Finder 中显示",
		unavailableMessage: "找不到此应用。请重新启用“自动电脑操作”插件后重试",
		settingsMessage: "请手动打开系统设置 > 隐私与安全性 > {permission}",
		accessibility: "辅助功能",
		screenRecording: "屏幕录制"
	},
	ja: {
		instruction: "{permission}を許可するには、{application}をシステム設定の一覧にドラッグしてください",
		backLabel: "戻る",
		finderLabel: "Finder で表示",
		unavailableMessage: "アプリが見つかりません。Computer Use を再度有効にしてください。",
		settingsMessage: "システム設定 > プライバシーとセキュリティ > {permission} を開いてください。",
		accessibility: "アクセシビリティ",
		screenRecording: "画面収録"
	},
	es: {
		instruction: "Arrastra {application} a la lista de Configuración del sistema para permitir {permission}",
		backLabel: "Volver",
		finderLabel: "Mostrar en Finder",
		unavailableMessage: "Aplicación no disponible. Vuelve a activar Computer Use e inténtalo de nuevo.",
		settingsMessage: "Abre Configuración del sistema > Privacidad y seguridad > {permission}.",
		accessibility: "Accesibilidad",
		screenRecording: "Grabación de pantalla"
	},
	fr: {
		instruction: "Glissez {application} dans la liste des Réglages Système pour autoriser {permission}",
		backLabel: "Retour",
		finderLabel: "Afficher dans le Finder",
		unavailableMessage: "Application introuvable. Réactivez Computer Use et réessayez.",
		settingsMessage: "Ouvrez Réglages Système > Confidentialité et sécurité > {permission}.",
		accessibility: "Accessibilité",
		screenRecording: "Enregistrement d'écran"
	},
	de: {
		instruction: "Ziehe {application} in die Liste in den Systemeinstellungen, um {permission} zu erlauben",
		backLabel: "Zurück",
		finderLabel: "Im Finder anzeigen",
		unavailableMessage: "Anwendung nicht verfügbar. Aktiviere Computer Use erneut.",
		settingsMessage: "Öffne Systemeinstellungen > Datenschutz & Sicherheit > {permission}.",
		accessibility: "Barrierefreiheit",
		screenRecording: "Bildschirmaufzeichnung"
	},
	ru: {
		instruction: "Перетащите {application} в список в Системных настройках, чтобы разрешить {permission}",
		backLabel: "Назад",
		finderLabel: "Показать в Finder",
		unavailableMessage: "Приложение недоступно. Снова включите Computer Use и повторите попытку.",
		settingsMessage: "Откройте Системные настройки > Конфиденциальность и безопасность > {permission}.",
		accessibility: "Доступность",
		screenRecording: "Запись экрана"
	},
	pt: {
		instruction: "Arraste {application} para a lista nos Ajustes do Sistema para permitir {permission}",
		backLabel: "Voltar",
		finderLabel: "Mostrar no Finder",
		unavailableMessage: "Aplicativo indisponível. Ative Computer Use novamente e tente de novo.",
		settingsMessage: "Abra Ajustes do Sistema > Privacidade e Segurança > {permission}.",
		accessibility: "Acessibilidade",
		screenRecording: "Gravação de tela"
	}
}));
/**
* Resolve native permission copy from the Client language; unsupported languages use English.
* @param pollIntervalMs Interval between native guide permission and position checks.
* @returns Provider-owned parameters for the selected permission action.
*/
function createPermissionParameters(pollIntervalMs) {
	return (method, permission, locale) => {
		const language = locale.toLowerCase().replace(/-.*/, "");
		const text = dictionaries.get(language) ?? en;
		const settingsMessage = text.settingsMessage.replace("{permission}", text[permission]);
		if (method === "openPermissionSettings") return {
			permission,
			settingsMessage
		};
		return {
			permission,
			settingsMessage,
			pollIntervalMs,
			instruction: text.instruction.replace("{permission}", text[permission]),
			backLabel: text.backLabel,
			finderLabel: text.finderLabel,
			unavailableMessage: text.unavailableMessage
		};
	};
}
//#endregion
//#region lib/types/native-build.js
/** Source-checkout preparation and installed macOS application resolution. */
const NativeApplication = z.object({ bundle: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
/**
* Validate the host before preparing a platform-specific application.
* @param platform - Node host platform.
* @param architecture - Node host architecture.
* @returns Supported macOS architecture.
* @throws When the current host has no native implementation.
*/
function nativeHostArchitecture(platform, architecture) {
	if (platform !== "darwin" || architecture !== "arm64" && architecture !== "x64") throw new Error("The macOS Computer Use provider requires macOS on Apple silicon or Intel");
	return architecture;
}
/**
* Resolve the immutable application selected by a packaged or source-build receipt.
* @param directory - Architecture-specific directory containing current.json and application generations.
* @param variant - Development or release application filename selected by the build or installation.
* @returns Executable inside the selected application bundle.
* @throws When the receipt is invalid or the application executable is missing.
*/
async function nativeExecutablePath(directory, variant) {
	const receipt = NativeApplication.parse(JSON.parse(await readFile(join(directory, "current.json"), "utf8")));
	const application = variant === "dev" ? "DSH Computer Use Dev.app" : "DSH Computer Use.app";
	const executable = join(directory, receipt.bundle, application, "Contents", "MacOS", "dsh-cua-native");
	await access(executable, constants.X_OK);
	return executable;
}
/**
* Recognize the repository-owned package location before allowing local compilation.
* @param packageRoot - Real directory containing the CUA package manifest.
* @returns True only for a CUA package in a DSH source checkout.
*/
async function isSourcePackage(packageRoot) {
	return sourceNativePackage(packageRoot, "packages/computer-use/cua-macos");
}
/**
* Build and sign an immutable development helper application with the selected Apple developer tools.
* The development variant has its own bundle identifier and the signature selected by `spec.sourceSigning`.
* @param spec - Checkout, target, managed process provider and cancellation/deadline limits.
* @returns Executable inside the prepared application, after complete compiler cleanup.
* @throws When preparation, cancellation, resource cleanup or receipt validation fails.
*/
async function buildNativeExecutable$1(spec) {
	const nativeRoot = join(spec.packageRoot, "native");
	const directory = join(nativeRoot, ".build", "prepared", spec.architecture);
	const signing = spec.sourceSigning;
	const signingArgs = typeof signing === "string" ? ["--identity", "-"] : [
		"--identity",
		signing.identity,
		"--keychain",
		signing.keychain
	];
	return buildNativeExecutable({
		...spec,
		lockPath: join(nativeRoot, ".build", "application-build"),
		argv: [
			"/usr/bin/xcrun",
			"python3",
			join(nativeRoot, "build_app.py"),
			"--scratch-path",
			join(nativeRoot, ".build", `runtime-${spec.architecture}`),
			"--output-directory",
			directory,
			"--arch",
			spec.architecture === "x64" ? "x86_64" : "arm64",
			"--variant",
			"dev",
			...signingArgs
		],
		resolveExecutable: () => nativeExecutablePath(directory, "dev")
	});
}
/**
* Prepare source builds on activation; installed packages carry their signed application.
* A package inside an Electron `app.asar` archive reads its application from the sibling `app.asar.unpacked`
* directory, which the Desktop installer populates so LaunchServices and process spawning can open the bundle.
* @param spec - Native preparation inputs for this host.
* @returns Executable inside a ready application without compiling or re-signing an installed package.
* @throws When an installed package carries no application receipt, naming the directory that was expected to hold it.
*/
async function prepareNativeExecutable(spec) {
	if (await isSourcePackage(spec.packageRoot)) return buildNativeExecutable$1(spec);
	const directory = join(spec.packageRoot.replace(/([\\/])app\.asar(?=[\\/])/u, "$1app.asar.unpacked"), "native", "bin", `darwin-${spec.architecture}`);
	let executable;
	try {
		executable = await nativeExecutablePath(directory, "release");
	} catch (error) {
		if (error.code !== "ENOENT" || error.path !== join(directory, "current.json")) throw error;
		throw new Error(`Computer use helper application is missing from ${directory}; this installation does not include the signed helper`, { cause: error });
	}
	spec.signal.throwIfAborted();
	return executable;
}
//#endregion
//#region lib/types/shared-native.js
const Ready$1 = z.object({
	type: z.literal("ready"),
	protocol: z.literal(1),
	runtimeKey: z.string(),
	pid: z.number().int().positive(),
	instanceId: z.string().min(1)
}).strict();
const Refusal = z.object({
	type: z.literal("error"),
	code: z.string().min(1),
	message: z.string()
}).strict();
const handshakeByteLimit = 8192;
function transportError(code, message, cause) {
	return Object.assign(new Error(message, { cause }), { code });
}
function asError(error) {
	return error instanceof Error ? error : transportError("NATIVE_CONNECT", "Native connection failed", error);
}
async function untilAbort(operation, signal) {
	const cancelled = Promise.withResolvers();
	const abort = () => {
		cancelled.reject(signal.reason);
	};
	if (signal.aborted) abort();
	else signal.addEventListener("abort", abort, { once: true });
	try {
		return await Promise.race([operation, cancelled.promise]);
	} finally {
		signal.removeEventListener("abort", abort);
	}
}
var SharedNativeChannel = class {
	owner;
	config;
	activity;
	stdin;
	stdout = new PassThrough();
	done;
	ready = Promise.withResolvers();
	closed = Promise.withResolvers();
	startup = new AbortController();
	startupTimer;
	launcher;
	launcherExit;
	launcherFinished = false;
	socket;
	socketClosed;
	connected = false;
	closing = false;
	cleanupTimer;
	cleanupFailure;
	constructor(owner, config, activity) {
		this.owner = owner;
		this.config = config;
		this.activity = activity;
		this.stdin = new Writable({
			write: (chunk, encoding, callback) => {
				this.ready.promise.then((socket) => {
					if (this.closing) callback(transportError("NATIVE_CLOSED", "Native connection is closing"));
					else try {
						socket.write(chunk, encoding, callback);
					} catch (error) {
						callback(asError(error));
					}
				}, callback);
			},
			final: (callback) => {
				this.close();
				callback();
			},
			destroy: (error, callback) => {
				this.close();
				callback(error);
			}
		});
		this.stdin.on("error", () => {});
		this.stdout.on("error", () => {});
		this.ready.promise.catch(() => {});
		this.closed.promise.catch(() => {});
		this.startupTimer = setTimeout(() => {
			this.startup.abort(transportError("NATIVE_CONNECT_TIMEOUT", `Native connection exceeded ${config.connectTimeoutMs}ms`));
		}, config.connectTimeoutMs);
		this.done = this.run();
		this.done.catch(() => {});
	}
	close() {
		if (this.closing) return;
		this.closing = true;
		clearTimeout(this.startupTimer);
		if (!this.connected) {
			this.startup.abort(transportError("NATIVE_CLOSED", "Native connection closed before it became ready"));
			this.socket?.destroy();
			if (!this.launcherFinished) this.launcher?.terminate();
		} else {
			this.socket?.end();
			this.cleanupTimer = setTimeout(() => {
				this.cleanupFailure = transportError("NATIVE_CLEANUP", `Native connection did not finish cleanup within ${this.config.graceMs}ms`);
				this.socket?.destroy(this.cleanupFailure);
			}, this.config.graceMs);
		}
	}
	waitForClose() {
		return this.closed.promise;
	}
	async run() {
		let failure;
		try {
			const socket = await this.connect(await this.prepare());
			this.startup.signal.throwIfAborted();
			clearTimeout(this.startupTimer);
			this.connected = true;
			this.ready.resolve(socket);
			await this.socketClosed;
		} catch (error) {
			failure = asError(this.startup.signal.aborted ? this.startup.signal.reason : error);
			this.ready.reject(failure);
			if (!this.closing) this.stdout.destroy(failure);
		} finally {
			clearTimeout(this.startupTimer);
			clearTimeout(this.cleanupTimer);
			this.closing = true;
			this.socket?.destroy();
			try {
				await this.cleanup();
			} catch (error) {
				this.cleanupFailure ??= asError(error);
			}
			this.stdin.destroy();
			if (this.cleanupFailure) {
				this.stdout.destroy(this.cleanupFailure);
				this.closed.reject(this.cleanupFailure);
			} else {
				this.stdout.end();
				this.closed.resolve();
			}
		}
		if (this.cleanupFailure) throw this.cleanupFailure;
		if (failure) throw failure;
	}
	async prepare() {
		const helperPath = await realpath(this.config.helperPath);
		const runtimeKey = createHash("sha256").update(await readFile(helperPath, { signal: this.startup.signal })).digest("hex");
		const uid = userInfo().uid;
		const directory = `/tmp/dsh-cua-${uid}`;
		try {
			await mkdir(directory, { mode: 448 });
		} catch (error) {
			if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
		}
		const stat = await lstat(directory);
		if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 511) !== 448) throw transportError("NATIVE_RUNTIME_DIRECTORY", "Native runtime directory must be a real, owner-only directory owned by the current user");
		return {
			helperPath,
			runtimeKey,
			directory
		};
	}
	async ensureShared({ helperPath, runtimeKey, directory }) {
		this.startup.signal.throwIfAborted();
		this.launcherFinished = false;
		this.launcher = this.owner.subprocess.spawn({
			argv: [
				helperPath,
				"--ensure-shared",
				"--runtime-key",
				runtimeKey,
				"--runtime-directory",
				directory,
				"--startup-timeout-ms",
				String(this.config.connectTimeoutMs)
			],
			cwd: this.config.cwd,
			graceMs: this.config.graceMs,
			signal: this.startup.signal,
			stdio: {
				stdin: "ignore",
				stdout: { maxBytes: 8192 },
				stderr: { maxBytes: 8192 }
			}
		});
		this.launcherExit = Promise.allSettled([this.launcher.done, this.launcher.waitForExit()]);
		const [outcome, range] = await untilAbort(this.launcherExit, this.startup.signal);
		this.launcherFinished = true;
		if (range.status === "rejected") throw range.reason;
		if (!range.value) throw transportError("NATIVE_CLEANUP", "Native launcher process range did not close");
		if (outcome.status === "rejected") throw outcome.reason;
		if (outcome.value.exitCode !== 0 || outcome.value.signal !== null) {
			const stdout = this.launcher.collected.stdout?.readFrom(0).text ?? "";
			let response;
			try {
				response = JSON.parse(stdout);
			} catch (_error) {}
			const refusal = Refusal.safeParse(response);
			if (refusal.success) throw transportError(refusal.data.code, refusal.data.message);
			const stderr = this.launcher.collected.stderr?.readFrom(0).text ?? "";
			throw transportError("NATIVE_STARTUP", `Native launcher failed (exit ${outcome.value.exitCode}, signal ${outcome.value.signal})${stderr ? `: ${stderr}` : ""}`);
		}
	}
	async connect(location) {
		for (;;) {
			await this.ensureShared(location);
			const socket = await this.connectOnce(join(location.directory, `${location.runtimeKey}.sock`), location.runtimeKey);
			if (socket) return socket;
			await setTimeout$1(25, void 0, { signal: this.startup.signal });
		}
	}
	async connectOnce(path, runtimeKey) {
		this.startup.signal.throwIfAborted();
		const socket = new Socket();
		this.socket = socket;
		const handshake = Promise.withResolvers();
		const ended = Promise.withResolvers();
		this.socketClosed = ended.promise;
		ended.promise.catch(() => {});
		let peerEnded = false;
		let socketError;
		let bytes = Buffer.alloc(0);
		const admission = { status: "pending" };
		const abort = () => {
			socket.destroy(asError(this.startup.signal.reason));
		};
		this.startup.signal.addEventListener("abort", abort, { once: true });
		socket.on("error", (error) => {
			socketError = error;
			handshake.reject(error);
		});
		socket.on("end", () => {
			peerEnded = true;
		});
		socket.on("close", () => {
			this.startup.signal.removeEventListener("abort", abort);
			const error = socketError ?? (peerEnded ? void 0 : transportError("NATIVE_EOF", "Native socket closed without cleanup acknowledgement"));
			handshake.reject(error ?? transportError("NATIVE_EOF", "Native socket ended before its handshake"));
			if (error) ended.reject(error);
			else ended.resolve();
		});
		socket.once("connect", () => {
			const { maxRequestBytes, maxResponseBytes, axTimeoutMs, textEventIntervalMs, maxClickHoldMs, screenshotTimeoutMs, timeoutMs, graceMs } = this.config;
			socket.write(JSON.stringify({
				type: "hello",
				protocol: 1,
				runtimeKey,
				config: {
					maxRequestBytes,
					maxResponseBytes,
					axTimeoutMs,
					textEventIntervalMs,
					maxClickHoldMs,
					screenshotTimeoutMs,
					timeoutMs,
					graceMs,
					recentActivityWindowMs: this.activity.recentActivityWindowMs,
					inputGap: this.activity.inputGap,
					activityReadKey: this.activity.activityReadKey
				}
			}) + "\n");
		});
		const receive = (chunk) => {
			const newline = chunk.indexOf(10);
			const length = newline < 0 ? chunk.length : newline + 1;
			if (bytes.length + length > handshakeByteLimit) {
				admission.status = "refused";
				socket.destroy(transportError("NATIVE_PROTOCOL", "Native handshake exceeded its byte limit"));
				return;
			}
			bytes = Buffer.concat([bytes, chunk.subarray(0, length)]);
			if (newline < 0) return;
			try {
				const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, -1)));
				const refusal = Refusal.safeParse(value);
				if (refusal.success) {
					admission.status = "refused";
					socket.destroy(transportError(refusal.data.code, refusal.data.message));
					return;
				}
				if (Ready$1.parse(value).runtimeKey !== runtimeKey) throw transportError("NATIVE_PROTOCOL", "Native handshake returned a different runtime identity");
				admission.status = "accepted";
				socket.removeListener("data", receive);
				this.startup.signal.removeEventListener("abort", abort);
				if (chunk.length > length) this.stdout.write(chunk.subarray(length));
				socket.pipe(this.stdout, { end: false });
				handshake.resolve();
			} catch (error) {
				admission.status = "refused";
				socket.destroy(transportError("NATIVE_PROTOCOL", "Native helper refused or returned an invalid handshake", error));
			}
		};
		socket.on("data", receive);
		socket.connect(path);
		try {
			await untilAbort(handshake.promise, this.startup.signal);
			return socket;
		} catch (error) {
			socket.destroy();
			await ended.promise.catch(() => {});
			if (admission.status === "pending" && error instanceof Error && "code" in error && [
				"ENOENT",
				"ECONNREFUSED",
				"ECONNRESET",
				"NATIVE_EOF"
			].includes(String(error.code))) return void 0;
			throw error;
		} finally {
			if (admission.status !== "accepted") socket.removeListener("data", receive);
		}
	}
	async cleanup() {
		if (!this.launcherFinished) this.launcher?.terminate();
		const controller = new AbortController();
		const timer = setTimeout(() => {
			controller.abort(transportError("NATIVE_CLEANUP", `Native startup cleanup exceeded ${this.config.graceMs}ms`));
		}, this.config.graceMs);
		try {
			const [, launcher] = await untilAbort(Promise.allSettled([Promise.resolve(this.socketClosed), Promise.resolve(this.launcherExit)]), controller.signal);
			if (launcher.status === "fulfilled" && launcher.value) {
				const range = launcher.value[1];
				if (range.status === "rejected") throw range.reason;
				if (!range.value) throw transportError("NATIVE_CLEANUP", "Native launcher process range did not close");
			}
		} finally {
			clearTimeout(timer);
		}
	}
};
/**
* Prepare or join the native process; writes wait for identity-checked readiness.
* @param owner - Provider owning the short-lived native startup command.
* @param config - Native runtime identity, operation limits and connection deadlines.
* @param activity - Per-connection window watch duration and foreground timing settings.
* @returns One independently disposable Agent connection, without operation replay.
*/
function createSharedNativeChannel(owner, config, activity) {
	return new SharedNativeChannel(owner, config, activity);
}
//#endregion
//#region lib/types/companions.js
/** Companions the shared helper application starts for a Host, lending them its Accessibility and Screen Recording grants. */
const Ready = z.object({ ready: z.literal(true) }).strict();
/**
* Start each companion over a control connection of its own. The connection stays open until the companion's signal
* aborts, which keeps the helper application running and responsible for the companion.
* @param owner - Provider owning the startup command of the shared helper.
* @param config - Native runtime identity, operation limits and connection deadlines.
* @param createChannel - Connection factory of this provider.
* @param logger - Receives a failed connection close.
* @returns The launcher.
*/
function createCompanionLauncher(owner, config, createChannel, logger) {
	let disposed = false;
	const connections = /* @__PURE__ */ new Set();
	return {
		async startCompanion(kind, socket, signal) {
			signal.throwIfAborted();
			if (disposed) throw new NativeError("NATIVE_CLOSED", "The macOS companion launcher is closing.");
			const client = new NativeClient(owner, config, createChannel);
			let closing;
			const release = () => {
				closing ??= client.dispose().catch((error) => {
					logger.warn(error);
				}).finally(() => {
					connections.delete(release);
					signal.removeEventListener("abort", aborted);
				});
				return closing;
			};
			const aborted = () => {
				release();
			};
			connections.add(release);
			signal.addEventListener("abort", aborted, { once: true });
			try {
				Ready.parse(await client.request("startCompanion", {
					kind,
					socket
				}, signal));
			} catch (error) {
				await release();
				throw error;
			}
		},
		async dispose() {
			disposed = true;
			await Promise.all(Array.from(connections, (close) => close()));
		}
	};
}
//#endregion
//#region lib/types/recent-activity.js
/** Pull the owning connection's pending window notices before an accepted model step. */
const Rows = z.array(z.object({
	appHandle: z.string().min(1).transform((handle) => handle),
	windowId: z.string().regex(/^[1-9][0-9]{0,9}$/),
	source: z.enum(["agent", "external-input"])
}).strict());
const noop = () => {};
const AppOperation = z.object({ params: z.object({ appHandle: z.string() }) });
const windowList = new Intl.ListFormat("en", { type: "conjunction" });
function activityText(rows) {
	const windows = {
		"external-input": /* @__PURE__ */ new Set(),
		agent: /* @__PURE__ */ new Set()
	};
	for (const { source, windowId } of rows) windows[source].add(windowId);
	const lines = [];
	for (const source of ["external-input", "agent"]) {
		const ids = [...windows[source]].sort((a, b) => Number(a) - Number(b));
		if (!ids.length) continue;
		const actor = source === "agent" ? "Another agent" : "A user or an automated program";
		const noun = ids.length === 1 ? "window" : "windows";
		lines.push(`${actor} interacted with ${noun} ${windowList.format(ids)}.`);
	}
	return `<system-reminder>\n${windows["external-input"].size + windows.agent.size === 1 ? `${lines[0]} Check its current state before acting on an earlier observation.` : [...lines, "Recheck any listed window before relying on an earlier observation."].join("\n")}\n</system-reminder>`;
}
/**
* Bind private activity queries to the native connection used by each Agent.
* @param ctx - Provider lifetime and model-step events.
* @param config - Validated macOS provider settings.
* @returns Native connection factory and authorized window-read hook for the shared executor.
*/
function watchWindowActivity(ctx, config) {
	const calls = new AsyncLocalStorage();
	const owners = /* @__PURE__ */ new WeakMap();
	const lifetime = new AbortController();
	ctx.effect(() => () => {
		lifetime.abort();
	});
	ctx.on("tools/execute", (exec, next) => {
		const { agent, definition } = exec;
		if (exec.name !== "cua" || !agent || !definition) return next();
		const existing = owners.get(agent);
		if (existing && !existing.used && AppOperation.safeParse(exec.arguments).success) existing.used = true;
		const { callId, rootCallId, token, name } = exec;
		const verify = async (appHandle, signal) => {
			const args = {
				method: "listWindows",
				params: { appHandle }
			};
			await definition.execute(args, {
				arguments: args,
				agent,
				name,
				callId,
				rootCallId,
				token,
				signal,
				deferContext: noop,
				concludeTurn: noop
			});
		};
		return calls.run({
			agent,
			verify
		}, next);
	});
	const createChannel = (owner, native) => {
		const call = calls.getStore();
		if (!call) return createSharedNativeChannel(owner, native, config);
		const readKey = randomUUID();
		const closed = new AbortController();
		const { recentActivityWindowMs, inputGap } = config;
		const channel = createSharedNativeChannel(owner, native, {
			recentActivityWindowMs,
			inputGap,
			activityReadKey: readKey
		});
		let reader;
		const entry = {
			signal: closed.signal,
			verify: call.verify,
			staged: [],
			used: false,
			take: (signal) => {
				reader ??= new NativeClient(owner, native, (host, bounds) => createSharedNativeChannel(host, bounds, {
					recentActivityWindowMs: "off",
					inputGap
				}));
				return reader.request("takeWindowActivity", { readKey }, signal);
			}
		};
		owners.set(call.agent, entry);
		const close = () => {
			closed.abort();
			if (owners.get(call.agent) === entry) owners.delete(call.agent);
		};
		const done = (async () => {
			try {
				await channel.done;
			} finally {
				close();
				await reader?.dispose();
			}
		})();
		return {
			stdin: channel.stdin,
			stdout: channel.stdout,
			done,
			close() {
				close();
				channel.close();
			},
			async waitForClose() {
				try {
					await channel.waitForClose();
				} finally {
					await reader?.dispose();
				}
			}
		};
	};
	ctx.on("agent/pre-step", async ({ agent, signal }, next) => {
		const decision = await next();
		const owner = owners.get(agent);
		if (decision.kind === "reject" || !owner?.used || signal.aborted) return decision;
		const connection = AbortSignal.any([owner.signal, lifetime.signal]);
		const active = AbortSignal.any([signal, connection]);
		const cancelled = () => active.aborted;
		try {
			const result = owner.read ? await owner.read.client.request("takeWindowActivity", {}, connection) : await owner.take(connection);
			owner.staged.push(...Rows.parse(result));
		} catch (error) {
			if (!connection.aborted) ctx.logger.warn("Could not collect window activity: %s", error);
		}
		if (cancelled() || !owner.staged.length) return decision;
		const allowed = /* @__PURE__ */ new Set();
		for (const handle of new Set(owner.staged.map((row) => row.appHandle))) try {
			if (owner.read) await owner.read.access.readCached(owner.read.client, handle, active, () => Promise.resolve());
			else await owner.verify(handle, active);
			allowed.add(handle);
		} catch (error) {
			if (cancelled()) break;
			ctx.logger.warn("Could not verify window activity: %s", error);
		}
		if (cancelled()) return decision;
		const rows = owner.staged.splice(0).filter((row) => allowed.has(row.appHandle));
		if (!rows.length) return decision;
		const notice = createUserMessage({
			source: {
				kind: "cua-activity",
				form: "notice",
				summary: "Computer use activity update"
			},
			content: [{
				type: "text",
				text: activityText(rows)
			}]
		});
		return {
			...decision,
			messages: [...decision.messages, notice]
		};
	}, { prepend: true });
	return {
		createChannel,
		windowRead(read) {
			const owner = owners.get(read.agent);
			if (owner) {
				owner.read = read;
				owner.used = true;
			}
			return noop;
		}
	};
}
//#endregion
//#region lib/types/ax-limits.js
/** Largest traversal budgets accepted by the macOS helper. */
const AX_TRAVERSAL_MAX = {
	maxElements: 1e5,
	maxDepth: 512
};
//#endregion
//#region lib/types/input-gap.js
/** Cordis defaults for the macOS actions that wait for desktop input to pause. */
function inputGapSchema(quietForMs, maxWaitMs, events) {
	const milliseconds = () => Schema.number().step(1).min(1).max(2 ** 31 - 1);
	return Schema.object({
		quietForMs: milliseconds().default(quietForMs),
		maxWaitMs: milliseconds().default(maxWaitMs),
		events: Schema.union([Schema.const("keyboard"), Schema.const("all")]).default(events)
	}).default({});
}
/** Resolve the three action policies used by the helper and its model guidance. */
const InputGapConfig = Schema.object({
	show: inputGapSchema(500, 2e3, "keyboard"),
	activate: inputGapSchema(1e3, 4e3, "keyboard"),
	useSystemInput: inputGapSchema(500, 1e3, "all")
}).default({});
//#endregion
//#region lib/types/guidance.js
/** Platform setup guidance prefixed to the shared application and window instructions. */
/** macOS operation levels, permissions, selectors, and native measurement units. */
const PLATFORM_GUIDANCE = "macOS: accessibility tree operations are available at app or window level. Simulated keyboard input is available at app level. Simulated mouse input is available at window level. pressKey, click, and drag accept command, control (or ctrl), option (or alt), shift, and fn. pressKey also accepts cmd for command. For pointer input on a sheet, select its window ID with app.getWindow(id). For menu items outside a window, use app.invoke(id). findApps searches /Applications, /System/Applications, and ~/Applications. Use the Computer Use permission page to grant the helper application Accessibility and Screen Recording permissions in System Settings. Native window and AX bounds use macOS points, while delivered screenshots carry their own pixel dimensions. show() restores a window on its own Space without taking focus; app.activate() may switch Spaces. Stage Manager can present reduced window geometry; explain any required foreground step before calling app.activate() or performing an advertised AXRaise action.";
function operationGuidance(treeAdvice, systemInput) {
	const catalog = COMMON_GUIDANCE.replace(/^CuaAppInfo = .*$/m, "$& On macOS, identity comes from the canonical application bundle path. For installations sharing an id, pass their non-null identity unchanged to cua.getApp. To select a specific running instance, pass String(pid); instances of the same installation can share both id and identity. Running records include a pid; stopped records omit it.").replace("## Simulated mouse\n", `## Simulated mouse\n${systemInput ? "Leave useSystemInput unset for ordinary operations, even after approval. " : ""}Prefer selectText for a supported text range and ordinary window-directed drag for a draggable control. If the effect is unclear, inspect the window before choosing another action.\n\n`).replace(PLATFORM_INPUT_NOTES, "");
	const methodDetails = new Map([
		["app.activate", "dispatched is false when the app was already in front."],
		["app.show", "If a window is already visible, no action is taken. Otherwise restore a window or ask the app to reopen one; the resulting window ID may be new."],
		["window.show", "If the selected window was closed, call app.show() and use the returned windowId. Use app.activate() to keep the app in front."],
		["cua.listApps", "Each row represents one running process."],
		["cua.findApps", "Each row represents an installation."],
		["sendKeyEvent", "For example W down, D down, D up, W up. A repeated 'down' for an ordinary held key sends one repeat without adding another hold."],
		["getAccessibilityTree", `Pass showDiff: true for a numbered tree, then apply edits in order: ~ updates a row, + inserts one, > moves its subtree. The position suffix ^P means first child of P (^root for the first root); >S means after sibling S. Unanchored + rows continue an insertion by indentation (first child or next sibling). Remove the listed IDs last. Use current actionable IDs for input. Omit showDiff or pass false for a full tree. macOS accepts maxElements up to 100000 and maxDepth up to 512. If the tree is truncated, select a narrower window or raise the reported limit on the next read. ${treeAdvice} Use element ids from the file only while that observation is current.`],
		["mouseMove", "By default macOS uses accessibility hover and returns HOVER_UNAVAILABLE without moving the pointer if hover is not supported at the target."],
		["toggleMouse", "Press over the selected foreground window. By default the window receives the events, even a release outside it, and the system button stays up."],
		["click", "By default, win.click(target) sends mouse events to the selected window without moving the system pointer. The window can be in the background. Some apps ignore background clicks. win.click(id) targets the center of the element’s full bounds. If that point falls outside the window, use win.click([x, y]) on a visible part of the control."]
	]);
	const systemDetails = systemInput ? new Map([
		["sendKeyEvent", "System down requires the selected foreground app; use the same useSystemInput value for explicit key up."],
		["mouseMove", "Physical movement requires an unobscured foreground target. Explain any necessary activation and observe the target again."],
		["toggleMouse", "Pass useSystemInput: true on each down to hold multiple system buttons in the same window. Up uses the route and window saved for that button. Physical moves can then drag, including your own mouse movements."],
		["pressKey", "System input requires the selected foreground application and sends modifiers and the main key through the system keyboard queue, then releases them in reverse order."],
		["drag", "Omitting useSystemInput or passing false directs the drag to the window without asking for mouse control. System input requires an unobscured foreground target, presses the requested keyboard modifiers, and releases the mouse button before those modifiers, including on cancellation."],
		["click", "With useSystemInput: true, the app must be in front and the click point unobscured. The system pointer moves to that point. Requested modifier keys are held for the click and released even on cancellation."]
	]) : void 0;
	return `${PLATFORM_GUIDANCE}

${catalog.replace(/^- ([\w.]+)\(.*$/gm, (entry, method) => {
		return [
			entry,
			methodDetails.get(method),
			systemDetails?.get(method)
		].filter(Boolean).join(" ");
	})}`;
}
const treeAdvice = {
	raw: "In persistent PTC, capture a large tree with const tree = await win.getAccessibilityTree(). Filter its lines in memory, or save it with await tools.write({ file_path: path, content: tree }) to a new workspace file. Search its contents with tools.grep({ path, pattern }) and use tools.read around a matching line. Use inspect to display the matches you need.",
	standalone: "Capture a large tree with const tree = await win.getAccessibilityTree(). Filter its lines in memory and use inspect to display the matches you need. If needed, save it to a new workspace file with node:fs/promises and use the session’s file tools to search it."
};
const activityGuidance = "After you read or act on a window, a notice identifies the first subsequent interaction by another agent or external input during its watch interval. Check the window before using an earlier observation.";
/**
* Select operation guidance for the current macOS configuration.
* @param kind - Program environment receiving the instructions.
* @param activityEnabled - Whether this connection reports recent activity.
* @param systemInput - Whether the profile exposes explicit system input.
* @param inputGap - Per-action input scope, required quiet time and wait budget for this connection.
* @returns Model-facing instructions for the configured operations.
*/
function macosGuidance(kind, activityEnabled, systemInput = false, inputGap = InputGapConfig({})) {
	function requirement(action, gap) {
		const input = gap.events === "keyboard" ? "keyboard" : "desktop";
		return `- ${action} requires ${gap.quietForMs} ms without ${input} input and waits up to ${gap.maxWaitMs} ms.`;
	}
	const waiting = [
		"Before dispatch, macOS checks for a quiet interval. If input is recent, it checks again at the interval shown below and once at the deadline.",
		"",
		requirement("`show()`", inputGap.show),
		requirement("`activate()`", inputGap.activate)
	];
	if (systemInput) waiting.push(`${requirement("An action using `useSystemInput: true`", inputGap.useSystemInput)} Explicit releases skip this check.`);
	waiting.push("", "USER_ACTIVE means the helper exhausted the wait budget and the action was not dispatched. Continue with background work if possible, or wait for the user before retrying.");
	const paragraphs = [operationGuidance(treeAdvice[kind], systemInput), waiting.join("\n")];
	if (activityEnabled) paragraphs.push(activityGuidance);
	return paragraphs.join("\n\n");
}
/** Native PTC operation instructions for the default configuration. */
const GUIDANCE = macosGuidance("raw", true);
macosGuidance("standalone", true);
//#endregion
//#region lib/types/index.js
/** macOS native CUA provider using the shared application and window API. */
const CAPABILITIES = {
	platform: "macos",
	systemInput: true,
	methods: [
		"activate",
		"click",
		"drag",
		"findApps",
		"getActionSchema",
		"getApp",
		"getCapabilities",
		"getState",
		"invoke",
		"launchApp",
		"listActions",
		"listApps",
		"listWindows",
		"mouseMove",
		"paste",
		"performAction",
		"pressKey",
		"screenshot",
		"scroll",
		"selectText",
		"sendKeyEvent",
		"setValue",
		"show",
		"toggleMouse",
		"typeText"
	],
	appLevelAccessibility: true,
	keyboard: ["app"],
	browser: false,
	coordinateSpace: "screenshot-pixels"
};
/** Loader plugin identity. */
const name = "cua-macos";
/** Services required by the shared CUA executor and the native launcher. */
const inject = [
	"computerUse",
	"tools",
	"systemPrompt",
	"subprocess",
	"agents"
];
/** Validate shared operation bounds and macOS source signing before preparing the helper. */
const Config = Schema.object({
	...CuaConfigFields,
	recentActivityWindowMs: Schema.union([Schema.const("off"), Schema.number().step(1).min(1).max(2 ** 31 - 1)]).default(3e4),
	inputGap: InputGapConfig,
	maxElements: CuaConfigFields.maxElements.max(AX_TRAVERSAL_MAX.maxElements).default(5e3),
	maxDepth: CuaConfigFields.maxDepth.max(AX_TRAVERSAL_MAX.maxDepth).default(50),
	permissionPollIntervalMs: Schema.number().step(1).min(100).max(2 ** 31 - 1).default(1e3),
	sourceSigning: Schema.union([Schema.const("ad-hoc"), Schema.object({
		identity: Schema.string().pattern(/^[^-\s]/).required(),
		keychain: Schema.string().pattern(/^\/.+/).required()
	})]).default("ad-hoc")
});
/**
* Mount logged native operations with separate Agent connections to the shared helper.
* @param ctx - Host context with computer-use, subprocess and tool services.
* @param config - Validated native preparation and operation bounds.
* @returns Completion after native preparation and tool registration.
*/
async function apply(ctx, config) {
	const createChannel = (owner, native) => createSharedNativeChannel(owner, native, config);
	const backend = {
		...config.recentActivityWindowMs === "off" ? { createChannel } : watchWindowActivity(ctx, config),
		heldInputState: true,
		getGuidance: (kind, systemInput) => macosGuidance(kind, config.recentActivityWindowMs !== "off", systemInput, config.inputGap),
		capabilities: CAPABILITIES,
		acceptsPidSelector: true,
		permissionParameters: createPermissionParameters(config.permissionPollIntervalMs)
	};
	let helperPath = config.helperPath;
	if (helperPath !== void 0) {
		if (!isAbsolute(helperPath)) throw new Error("macOS CUA helperPath must be absolute");
	} else {
		const architecture = nativeHostArchitecture(process.platform, process.arch);
		const controller = new AbortController();
		const prepared = prepareNativeExecutable({
			packageRoot: resolve(fileURLToPath(new URL("..", import.meta.url))),
			architecture,
			sourceSigning: config.sourceSigning,
			subprocess: ctx.subprocess,
			timeoutMs: config.buildTimeoutMs,
			graceMs: config.graceMs,
			signal: controller.signal
		});
		ctx.effect(() => async () => {
			controller.abort();
			await prepared.catch(() => {});
		}, "cua-macos.native-preparation");
		helperPath = await prepared;
		controller.signal.throwIfAborted();
	}
	const companions = createCompanionLauncher(ctx, installCua(ctx, config, {
		helperPath,
		...backend
	}), createChannel, ctx.logger);
	ctx.provide("cuaCompanionLauncher", companions);
	ctx.effect(() => () => companions.dispose(), "cua-macos.companions");
}
//#endregion
export { Config, GUIDANCE, apply, inject, name };
