// three 的 examples/jsm/libs 下没有提供该解码器的类型声明，这里补一个最小声明。
// 内部实现由 three 官方提供，方法签名随版本变化，故用 any 避免与 GLTFLoader 的入参类型漂移。
declare module 'three/examples/jsm/libs/meshopt_decoder.module.js' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export const MeshoptDecoder: any;
}