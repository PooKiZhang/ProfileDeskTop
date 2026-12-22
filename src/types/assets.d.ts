/** vite 的静态资源查询后缀（?url / ?raw）返回的是字符串地址 */
declare module '*?url' {
  const src: string;
  export default src;
}
