module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/src"],
  testMatch: ["**/__tests__/**/*.test.ts"],
  transform: { "^.+\\.tsx?$": ["ts-jest", { tsconfig: { strict: true, esModuleInterop: true, isolatedModules: true, rootDir: "./src", types: ["jest"] }, diagnostics: { ignoreCodes: ["TS151001"] } }] },
};
