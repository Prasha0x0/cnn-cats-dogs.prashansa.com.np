export const kernels: Record<string,number[]> = {
  Edge:[-1,-1,-1,-1,8,-1,-1,-1,-1],
  Vertical:[-1,0,1,-2,0,2,-1,0,1],
  Horizontal:[-1,-2,-1,0,0,0,1,2,1],
  Sharpen:[0,-1,0,-1,5,-1,0,-1,0],
  Blur:Array<number>(9).fill(1/9),
  Emboss:[-2,-1,0,-1,1,1,0,1,2]
};
