/* ecdsa_host.c - same mbedTLS calls as the firmware (keygen, public key, raw r||s sign), run on a PC */
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#include "mbedtls/ecp.h"
#include "mbedtls/ecdsa.h"
#include "mbedtls/bignum.h"
#ifndef MBEDTLS_PRIVATE
#define MBEDTLS_PRIVATE(m) m
#endif
static int rng(void *p, unsigned char *b, size_t n){ FILE*f=fopen("/dev/urandom","rb"); size_t got=fread(b,1,n,f); fclose(f); return got==n ? 0 : -1; }
static void hx(const unsigned char*p,size_t n){for(size_t i=0;i<n;i++)printf("%02x",p[i]);}
int main(){
  unsigned char priv[32], pub[65], sig[64], dig[32];
  for(int i=0;i<32;i++) dig[i]=i*7;
  mbedtls_ecp_keypair kp; mbedtls_ecp_keypair_init(&kp);
  if(mbedtls_ecp_gen_key(MBEDTLS_ECP_DP_SECP256R1,&kp,rng,NULL)) return 1;
  mbedtls_mpi_write_binary(&kp.MBEDTLS_PRIVATE(d),priv,32);
  mbedtls_ecp_keypair_free(&kp);
  mbedtls_ecp_group grp; mbedtls_ecp_point Q; mbedtls_mpi d,r,s;
  mbedtls_ecp_group_init(&grp); mbedtls_ecp_point_init(&Q); mbedtls_mpi_init(&d); mbedtls_mpi_init(&r); mbedtls_mpi_init(&s);
  mbedtls_ecp_group_load(&grp,MBEDTLS_ECP_DP_SECP256R1);
  mbedtls_mpi_read_binary(&d,priv,32);
  mbedtls_ecp_mul(&grp,&Q,&d,&grp.G,rng,NULL);
  size_t olen=0; mbedtls_ecp_point_write_binary(&grp,&Q,MBEDTLS_ECP_PF_UNCOMPRESSED,&olen,pub,sizeof pub);
  if(mbedtls_ecdsa_sign(&grp,&r,&s,&d,dig,32,rng,NULL)) return 2;
  mbedtls_mpi_write_binary(&r,sig,32); mbedtls_mpi_write_binary(&s,sig+32,32);
  printf("PUB "); hx(pub,65); printf("\nSIG "); hx(sig,64); printf("\nDIG "); hx(dig,32); printf("\n");
  return 0;}
