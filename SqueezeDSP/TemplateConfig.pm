package Plugins::SqueezeDSP::TemplateConfig;
=pod
 Moved config settings to own file so as to be easier to manage
 
=cut

sub get_config_revision
{
	my $configrevision = "0.2.10";
	return $configrevision;
}

# 0.2.10 Every format that a player takes has its rules: FLAC, WAV or PCM, and MP3. Output.pm puts the chosen depth and highest rate
#        into the command as a stream starts. Added PCM for players that do not take WAV
# 0.2.09 soc, sof and smp raw PCM goes straight to the convolver, as it now reads 32 bit whole numbers. Needs an engine built with foxAudioLib 5cf736f or later
# 0.2.08 mp3 is resampled where the player needs it
# 0.2.07 Added son for SpotOn plugin: the Ogg it otherwise passes straight to the player. SpotOn does the seeking
# 0.2.06 Rules are written only for players with the DSP on
# 0.2.05 A repeated header is a second rule, tried when LMS rejects the first. Files have their own F rule first: with I and F in one
#        rule LMS feeds the file through stdin, which is slow to start when it holds cover art.
#        aac: faad writes a WAV header, as it can decode at twice the rate LMS reports. hls: seeks, and is read as the 24 bit it is.
#        aif, wav, ogf, ogg and ops can seek. wma reads stdin too. Added sls and wvpx. 16 bit WAV rules keep to the player's sample rate.
# 0.2.04 dsf and dff to MP3 now converted to 48kHz by ffmpeg, cleaner than leaving it to lame and less work for the convolver
# 0.2.03 Added sof (FLAC) and smp (MP3) values for SpotOn plugin; soc, sof and smp raw PCM is converted to 24 bit by sox before the convolver
# 0.2.02 Added soc values for SpotOn plugin and amended dsf and dff to use pcm_s24le for 24 bit output, added wav16 output template for non-FLAC clients
# 0.2.01 Amended all settings to use new SqueezeDSP adapter Eliminated wav16 replace with MP3
# 0.1.11 corrected ogf line which had duplicate convolver app.
# 0.1.10 added hls flc and wav
# 1.0.9 alc format is sensitive to where the parameters are for faad, standardised for all faad based transcoding
# 1.0.8 Change to mp3 as raw format caused chipmunk chatter on talkSport, issue with wmadec decoding addressed
# 1.0.7 Correction to mp4 and mp4x, alc, alcx formats
# 1.0.6 Correction to ogf format
# 1.0.5 major tidy up. SqueezeDSP can handle raw pcm and aif properly now so no need for intermediate Sox process. fixed some typos and formatting errors too, mainly on 16 bit.
# 1.0.4 one off beta fix
# 1.03 fix for pausing Qobuz
# transcode for 24-bit FLAC output (sb2, sb3, transporter)
# aac & mp4 added by jb
# deleted aap entry - jb
# replaced alc - jb
# added spt (spotty) (jb)
# changed FLAC compressions level to 0 (was 5)
# v.05 amended flac to FRIT - needed change to DSP to handle error when track skipping
# amended Ogg-flc, wasn't playing, but now working. amended aac to make it more standard, no diff noted however
# amended aif file, now playing (bit of a long path); added mp4x and alcx
# v.07 added in mapping for ogf and corrected spt wav mapiing for 16 bit
# v.08 aif not being used in preference to default, change command header
# v.09 amended settings for Spotty, use URL not FILE fixed bit rate and removed reliance on SoX for PCM to Wav conversion
# v.10 amended settings for mp3, use sox instead of lame as problem with skipping within a track.
# v.11 amended settings for aif, use sox instead of flac for 24 bit, wasn't working and brings it into line with 16 bit.

sub template_MP3
{
	return <<'EOF1';

aac mp3 * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

aif mp3 * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

aif mp3 * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

alc mp3 * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

alcx mp3 * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$  |  [$CONVAPP$]  --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ape mp3 * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[mac] $FILE$ - -d |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

dsf mp3 * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$  $END$ -ar 48000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3 

dff mp3 * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -ar 48000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3 

flc mp3 * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

flc mp3 * $CLIENTID$
	# IT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

hls mp3 * $CLIENTID$
	# RB:{BITRATE=-B %B}T:{START=-ss %s}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

mov mp3 * $CLIENTID$
	# FRD:{RESAMPLE=--maxSampleRate=%d}
	[mov123] $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

mp3 mp3 * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q --buffer 2048 -t mp3 $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

mp4 mp3 * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

mp4x mp3  * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$  |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

mpc mp3 * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[mppdec] --silent --prev --gain 3 - - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

ogg mp3 * $CLIENTID$
	# FT:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ogg mp3 * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ogf mp3 * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ogf mp3 * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ops mp3 * $CLIENTID$
	# FB:{BITRATE=--abr %B}T:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

ops mp3 * $CLIENTID$
	# IB:{BITRATE=--abr %B}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

sls mp3 * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[sls] $FILE$ - -s |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

soc mp3 * $CLIENTID$
    # I
    [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

smp mp3 * $CLIENTID$
    # I
    [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

son mp3 * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

spt mp3 * $CLIENTID$
	# RT:{START=--start-position %s}
	[spotty] -n Squeezebox -c "$CACHE$" --single-track $URL$ --bitrate 320 --disable-discovery --disable-audio-cache $START$  |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM  --trackURL=$URL$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

wav mp3 * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wav mp3 * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wma mp3 * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wma mp3 * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wmal mp3 * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wmal mp3 * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wmap mp3 * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wmap mp3 * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3

wvp mp3 * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=MP3

wvpx mp3 * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=MP3


EOF1
}


# The WAV rules with no header, for players that list pcm but not wav
sub template_PCM
{
	my $rules = template_WAV();
	$rules =~ s/^(\w+) wav /$1 pcm /mg;
	$rules =~ s/--formatout=WAV/--formatout=PCM/g;
	return $rules;
}

sub template_WAV
{
	return <<'EOF1';

aac wav * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

aif wav * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

aif wav * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

alc wav * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

alcx wav * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$  |  [$CONVAPP$]  --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ape wav * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[mac] $FILE$ - -d |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

dsf wav * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$  $END$ -c:a pcm_s24le -ar 384000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV 

dff wav * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar 384000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV 

flc wav * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

flc wav * $CLIENTID$
	# IT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

hls wav * $CLIENTID$
	# RB:{BITRATE=-B %B}T:{START=-ss %s}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

mov wav * $CLIENTID$
	# FRD:{RESAMPLE=--maxSampleRate=%d}
	[mov123] $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

mp3 wav * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q --buffer 2048 -t mp3 $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

mp4 wav * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

mp4x wav * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$  |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

mpc wav * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[mppdec] --silent --prev --gain 3 - - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ogg wav * $CLIENTID$
	# FT:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ogg wav * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ogf wav * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ogf wav * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ops wav * $CLIENTID$
	# FB:{BITRATE=--abr %B}T:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

ops wav * $CLIENTID$
	# IB:{BITRATE=--abr %B}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

sls wav * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[sls] $FILE$ - -s |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

soc wav * $CLIENTID$
    # I
    [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

son wav * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

spt wav * $CLIENTID$
	# RT:{START=--start-position %s}
	[spotty] -n Squeezebox -c "$CACHE$" --single-track $URL$ --bitrate 320 --disable-discovery --disable-audio-cache $START$  |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM  --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wav wav * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wav wav * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wma wav * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wma wav * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wmal wav * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wmal wav * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wmap wav * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wmap wav * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wvp wav * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

wvpx wav * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=16 --formatout=WAV

EOF1
}


sub template_FLAC
{
	return <<'EOF1';

aac flc * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

aif flc * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

aif flc * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

alc flc * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$]  --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

alcx flc * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$]  --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ape flc * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[mac] $FILE$ - -d |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

dsf flc * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$  $END$ -c:a pcm_s24le -ar 384000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

dff flc * $CLIENTID$
	# FT:{START=-ss %s}U:{END=-to %u}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$  -c:a pcm_s24le -ar 384000 -f wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

flc flc * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

flc flc * $CLIENTID$
	# IT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

hls flc * $CLIENTID$
	# RB:{BITRATE=-B %B}T:{START=-ss %s}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

mov flc * $CLIENTID$
	# FRD:{RESAMPLE=--maxSampleRate=%d}
	[mov123] $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

mp3 flc * $CLIENTID$
	# IFD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q --buffer 2048 -t mp3 $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

mp4 flc * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

mp4x flc  * $CLIENTID$
	# FT:{START=-j %s}U:{END=-e %u}D:{RESAMPLE=--maxSampleRate=%d}
	[faad] -q -w -f 1 $START$ $END$ $FILE$  |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$  --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

mpc flc * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[mppdec] --silent --prev --gain 3 - - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

ogg flc * $CLIENTID$
	# FT:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ogg flc * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ogf flc * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ogf flc * $CLIENTID$
	# IRD:{RESAMPLE=--maxSampleRate=%d}
	[flac] --ogg -dcs --force-raw-format --endian=little --sign=signed $START$ $END$ -- $FILE$ |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ops flc * $CLIENTID$
	# FB:{BITRATE=--abr %B}T:{START=trim %s}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

ops flc * $CLIENTID$
	# IB:{BITRATE=--abr %B}D:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t opus $FILE$ -t wav - $START$ |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

sls flc * $CLIENTID$
	# FD:{RESAMPLE=--maxSampleRate=%d}
	[sls] $FILE$ - -s |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

soc flc * $CLIENTID$
    # I
    [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

sof flc * $CLIENTID$
    # I
    [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

son flc * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[sox] -q -t ogg $FILE$ -t wav - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

spt flc * $CLIENTID$
	# RT:{START=--start-position %s}
	[spotty] -n Squeezebox -c "$CACHE$" --single-track $URL$ --bitrate 320 --disable-discovery --disable-audio-cache $START$  |  [$CONVAPP$] --bitsin=$SAMPLESIZE$ --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM  --trackURL=$URL$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

wav flc * $CLIENTID$
	# FT:{START=--skip=%t}D:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wav flc * $CLIENTID$
	# ID:{RESAMPLE=--maxSampleRate=%d}
	[$CONVAPP$] --input $FILE$ $START$ --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wma flc * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wma flc * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wmal flc * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wmal flc * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wmap flc * $CLIENTID$
	# FT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC

wmap flc * $CLIENTID$
	# IT:{START=-ss %t}U:{END=-to %v}D:{RESAMPLE=--maxSampleRate=%d}
	[ffmpeg] -loglevel quiet $START$ -i $FILE$ $END$ -c:a pcm_s24le -ar $SAMPLERATE$ -ac $CHANNELS$ -f s24le - |  [$CONVAPP$] --bitsin=24 --samplerate=$SAMPLERATE$ --be=false --channels=$CHANNELS$ --formatin=PCM --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC


wvp flc * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$"  --bitsout=24 --formatout=FLC

wvpx flc * $CLIENTID$
	# FT:{START=--skip=%t}U:{END=--until=%v}D:{RESAMPLE=--maxSampleRate=%d}
	[wvunpack] $FILE$ -wq $START$ $END$ -o - |  [$CONVAPP$] --trackURL=$URL$ $RESAMPLE$ --Clientid="$CLIENTID$" --bitsout=24 --formatout=FLC



EOF1
}
1
;