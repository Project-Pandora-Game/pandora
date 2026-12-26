import ReactRefreshWebpackPlugin from '@pmmmwh/react-refresh-webpack-plugin';
import postcssAutoprefixer from 'autoprefixer';
import { execSync } from 'child_process';
import CopyWebpackPlugin from 'copy-webpack-plugin';
import ForkTsCheckerWebpackPlugin from 'fork-ts-checker-webpack-plugin';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import { loadEnvFile } from 'node:process';
import { join } from 'path';
import ReactRefreshTypeScript from 'react-refresh-typescript';
import webpack from 'webpack';
import 'webpack-dev-server';

import { CreateEnvParser, type EnvInputJson } from 'pandora-common';
import { WEBPACK_CONFIG, type CLIENT_CONFIG, type VersionData } from './src/config/definition.ts';

const GIT_COMMIT_HASH = execSync('git rev-parse --short HEAD').toString().trim();
const GIT_DESCRIBE = execSync('git describe --tags --always --dirty').toString().trim();
const BUILD_TIME = 1000 * Math.floor(Date.now() / 1000);

// Load .env file
loadEnvFile('./.env');

// Load options from environment

const {
	DIRECTORY_ADDRESS,
	EDITOR_ASSETS_ADDRESS,
	EDITOR_ASSETS_OFFICIAL_ADDRESS,
	EXTRA_ASSETS_ADDRESS,
	WEBPACK_DEV_SERVER_PORT,
	WEBPACK_DEV_SERVER_SECURE,
	USER_DEBUG,
	DIST_DIR_OVERRIDE,
} = CreateEnvParser(WEBPACK_CONFIG)();

const SRC_DIR = join(import.meta.dirname, 'src');
const DIST_DIR = DIST_DIR_OVERRIDE ?? join(import.meta.dirname, 'dist');
const GAME_NAME = 'Pandora';

type WebpackMinimizer = webpack.WebpackPluginInstance | '...';

interface WebpackEnv {
	prod?: boolean;
}

export default function (env: WebpackEnv): webpack.Configuration {
	const mode = env.prod ? 'production' : 'development';
	return {
		devServer: {
			server: WEBPACK_DEV_SERVER_SECURE ? 'https' : 'http',
			historyApiFallback: {
				rewrites: [
					{ from: /^\/editor/, to: '/editor/index.html' },
					{ from: /./, to: '/index.html' },
				],
			},
			hot: true,
			open: false,
			client: {
				overlay: {
					// Do not show runtime error overlay - we have our own reporter
					runtimeErrors: false,
				},
			},
			devMiddleware: {
				writeToDisk: true,
			},
			port: WEBPACK_DEV_SERVER_PORT,
			proxy: [
				{
					context: '/server-proxy/directory',
					pathRewrite: { '^/server-proxy/directory': '' },
					target: 'http://localhost:25560',
					ws: true,
					secure: false,
				},
				{
					context: '/server-proxy/shard',
					pathRewrite: { '^/server-proxy/shard': '' },
					target: 'http://localhost:25561',
					ws: true,
					secure: false,
				},
			],
		},
		devtool: env.prod ? 'source-map' : 'inline-source-map',
		entry: {
			'index': join(SRC_DIR, 'index.tsx'),
			'editor/index': join(SRC_DIR, 'editor', 'index.tsx'),
		},
		mode,
		module: {
			parser: {
				'css/auto': {
					exportType: env.prod ? 'link' : 'style',
				},
			},
			rules: GenerateRules(env),
		},
		optimization: {
			minimizer: GenerateMinimizer(env),
			usedExports: env.prod ? true : false,
		},
		output: {
			path: DIST_DIR,
			clean: true,
			filename: `[name]${env.prod ? '.[contenthash]' : ''}.js`,
			cssFilename: '[name].[contenthash].css',
			cssChunkFilename: '[id].[contenthash].css',
			hashFunction: 'sha256',
			hashDigest: 'base64url',
			hashDigestLength: 16,
			publicPath: '/',
		},
		target: 'browserslist',
		plugins: GeneratePlugins(env),
		resolve: {
			extensions: ['.ts', '.tsx', '.js'],
		},
		performance: {
			assetFilter: (assetFilename: string) => {
				// Ignore map files
				return !/\.map$/.test(assetFilename) &&
					// Ignore editor assets
					!/^editor\//.test(assetFilename);
			},
			// Increase limit to 3 MiB
			maxAssetSize: 3 * 1024 * 1024,
			maxEntrypointSize: 3 * 1024 * 1024,
		},
		infrastructureLogging: {
			level: 'log',
		},
	};
}

function GeneratePlugins(env: WebpackEnv): webpack.WebpackPluginInstance[] {
	const plugins: webpack.WebpackPluginInstance[] = [
		new ForkTsCheckerWebpackPlugin({
			async: false,
			typescript: {
				memoryLimit: 4 * 1024, // In MB
				configOverwrite: {
					compilerOptions: {
						skipLibCheck: !env.prod,
						sourceMap: false,
						inlineSourceMap: false,
						declarationMap: false,
						jsx: env.prod ? 'react-jsx' : 'react-jsxdev',
					},
				},
			},
		}),
		new webpack.DefinePlugin({
			'process.env': JSON.stringify({
				NODE_ENV: env.prod ? 'production' : 'development',
				GAME_NAME,
				DIRECTORY_ADDRESS,
				EDITOR_ASSETS_ADDRESS,
				EDITOR_ASSETS_OFFICIAL_ADDRESS,
				EXTRA_ASSETS_ADDRESS,
				USER_DEBUG,
				GIT_COMMIT_HASH,
				GIT_DESCRIBE,
				BUILD_TIME,
			} satisfies EnvInputJson<typeof CLIENT_CONFIG>),
		}),
		new HtmlWebpackPlugin({
			template: join(SRC_DIR, 'index.ejs'),
			title: GAME_NAME,
			favicon: join(SRC_DIR, 'assets/favicon.png'),
			chunks: ['index'],
		}),
		new HtmlWebpackPlugin({
			template: join(SRC_DIR, 'editor', 'index.ejs'),
			title: `${GAME_NAME} Editor`,
			filename: 'editor/index.html',
			favicon: join(SRC_DIR, 'assets/favicon.png'),
			chunks: ['editor/index'],
		}),
		new GenerateStringPlugin('version.json', JSON.stringify({
			gitDescribe: GIT_DESCRIBE,
			gitCommitHash: GIT_COMMIT_HASH,
			buildTime: BUILD_TIME,
		} satisfies VersionData)),
		new CopyWebpackPlugin({
			patterns: [
				{ from: 'static' },
			],
		}),
	];

	if (env.prod) {
		// Nothing here
	} else {
		plugins.push(new ReactRefreshWebpackPlugin({
			overlay: false,
		}));
	}

	return plugins;
}

function GenerateRules(env: WebpackEnv): webpack.RuleSetRule[] {
	const moduleRules: webpack.RuleSetRule[] = [
		{
			test: /\.tsx?$/i,
			exclude: /node_modules/,
			use: [{
				loader: 'ts-loader',
				options: {
					configFile: 'tsconfig.json',
					compilerOptions: {
						jsx: env.prod ? 'react-jsx' : 'react-jsxdev',
					},
					getCustomTransformers: () => ({
						// eslint-disable-next-line @typescript-eslint/ban-ts-comment
						// @ts-ignore: The typings somehow feel borked with ESM, but it works.
						before: [!env.prod && ReactRefreshTypeScript()].filter(Boolean),
					}),
				},
			}],
		},
		{
			test: /\.scss$/i, // only for scss, not plain css
			type: 'css/auto',
			use: [
				{
					loader: 'postcss-loader',
					options: {
						postcssOptions: {
							plugins: [postcssAutoprefixer()],
						},
					},
				},
				{ loader: 'sass-loader' },
			],
		},
		{
			test: /\.(png|jpe?g|gif|svg|eot|ttf|woff2?|mp3|wav)$/i,
			type: 'asset/resource',
			generator: {
				filename: 'assets/[name].[contenthash][ext][query]',
			},
		},
		{
			enforce: 'pre',
			test: /\.js$/i,
			exclude: /node_modules/,
			loader: 'source-map-loader',
		},
	];

	return moduleRules;
}

function GenerateMinimizer(_env: WebpackEnv): WebpackMinimizer[] {
	const minimizer: WebpackMinimizer[] = ['...'];
	return minimizer;
}

class GenerateStringPlugin {
	private readonly _asset: string;
	private readonly _value: string;

	public readonly name: string = 'GenerateStringPlugin';

	constructor(asset: string, value: string) {
		this._asset = asset;
		this._value = value;
	}

	public apply(compiler: webpack.Compiler) {
		compiler.hooks.thisCompilation.tap(this.name, (compilation) => {
			compilation.hooks.processAssets.tap(
				{
					name: this.name,
					stage: webpack.Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL,
				},
				() => {
					compilation.emitAsset(
						this._asset,
						new webpack.sources.RawSource(this._value),
					);
				},
			);
		});
	}
}
