const path = require('path');
const { LicenseWebpackPlugin } = require('license-webpack-plugin');

const SEPARATOR = `\n\n${'-'.repeat(80)}\n\n`;

const renderNotices = (modules) => {
  const notices = modules.map(
    ({ name, packageJson, licenseId, licenseText }) =>
      `${name} ${packageJson.version}\nLicense: ${licenseId}\n\n${licenseText.trim()}`
  );

  return `${[
    'Third-party software bundled into dist/umd/index.js and dist/demo/index.js',
    ...notices,
  ].join(SEPARATOR)}\n`;
};

module.exports = {
  mode: 'production',
  entry: './src/umd.ts',
  output: {
    path: path.resolve(__dirname, '../dist/umd'),
    filename: 'index.js',
    library: 'DigitalSambaEmbedded',
    libraryTarget: 'umd',
    globalObject: 'this',
  },
  module: {
    rules: [
      {
        test: /\.ts(x*)?$/,
        exclude: /node_modules/,
        use: {
          loader: 'ts-loader',
          options: {
            configFile: 'config/tsconfig.umd.json',
          },
        },
      },
    ],
  },
  resolve: {
    extensions: ['.ts', '.js', '.tsx', '.jsx'],
  },
  plugins: [
    new LicenseWebpackPlugin({
      outputFilename: '../THIRD-PARTY-NOTICES.txt',
      perChunkOutput: false,
      // webpack adds its own runtime code to the bundle.
      additionalModules: [
        { name: 'webpack', directory: path.dirname(require.resolve('webpack/package.json')) },
      ],
      renderLicenses: renderNotices,
      handleMissingLicenseType: (name) => {
        throw new Error(`No licence type found for ${name}`);
      },
      handleMissingLicenseText: (name, license) => {
        throw new Error(`No licence text found for ${name} (${license})`);
      },
    }),
  ],
};
