// PTX embebido de la autoprueba: y[i] = 2.0f * x[i] + 1.0f.
// version 7.0 / target sm_75: el driver hace JIT a sm_75 (RTX 2060)
// y a sm_120 (RTX 5070 Ti) sin nvcc en tiempo de ejecucion.
#pragma once

inline constexpr const char* kAutopruebaPtx = R"PTX(
.version 7.0
.target sm_75
.address_size 64
.visible .entry autoprueba(.param .u64 autoprueba_param_0, .param .u64 autoprueba_param_1, .param .u32 autoprueba_param_2)
{
	.reg .pred %p<2>;
	.reg .f32 %f<4>;
	.reg .u32 %r<6>;
	.reg .u64 %rd<7>;
	ld.param.u64 %rd1, [autoprueba_param_0];
	ld.param.u64 %rd2, [autoprueba_param_1];
	ld.param.u32 %r1, [autoprueba_param_2];
	mov.u32 %r2, %ctaid.x;
	mov.u32 %r3, %ntid.x;
	mov.u32 %r4, %tid.x;
	mad.lo.u32 %r5, %r2, %r3, %r4;
	setp.ge.u32 %p1, %r5, %r1;
	@%p1 bra $L__salida;
	cvt.u64.u32 %rd3, %r5;
	shl.b64 %rd4, %rd3, 2;
	add.u64 %rd5, %rd1, %rd4;
	ld.global.f32 %f1, [%rd5];
	mul.f32 %f2, %f1, 0f40000000;
	add.f32 %f3, %f2, 0f3F800000;
	add.u64 %rd6, %rd2, %rd4;
	st.global.f32 [%rd6], %f3;
$L__salida:
	ret;
}
)PTX";
